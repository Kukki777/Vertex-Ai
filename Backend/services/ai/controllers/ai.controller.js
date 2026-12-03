import { AIMessage, HumanMessage, SystemMessage } from "@langchain/core/messages";
import Project from "../../project/models/project.model.js";
import ChatMessage from "../models/chatMessage.model.js";
import {
    AI_CREDIT_COST,
    creditSnapshot,
    deductCredits,
    syncSessionCredits,
} from "../../../shared/credits.js";
import { buildSystemPrompt } from "../agent/prompt.js";
import { runAgent } from "../agent/graph.js";
import { createWorkspace } from "../agent/tools.js";

const HISTORY_LIMIT = 40;
const MAX_MESSAGE_LENGTH = 8000;

const userIdOf = (req) => req.headers["x-user-id"] || req.user?._id;

const toClientMessage = (message) => ({
    role: message.role,
    content: message.content || "",
    tools: Array.isArray(message.tools) ? message.tools : [],
});

const sanitizeHistory = (history) => {
    if (!Array.isArray(history)) return [];

    return history
        .filter((item) => item && (item.role === "user" || item.role === "assistant"))
        .map((item) => ({
            role: item.role,
            content: String(item.content || "").slice(0, MAX_MESSAGE_LENGTH * 2),
        }))
        .filter((item) => item.content.trim())
        .slice(-20);
};

export const getHistory = async (req, res) => {
    try {
        const userId = userIdOf(req);
        const { projectId } = req.query;

        if (!userId || !projectId) {
            return res.status(400).json({
                success: false,
                message: "projectId is required",
            });
        }

        const messages = await ChatMessage.find({
            user: userId,
            project: projectId,
        })
            .sort({ createdAt: 1 })
            .limit(HISTORY_LIMIT)
            .lean();

        return res.status(200).json({
            success: true,
            data: messages.map(toClientMessage),
        });
    } catch (error) {
        console.error("GET AI HISTORY ERROR:", error);
        return res.status(500).json({
            success: false,
            message: "Could not load chat history",
        });
    }
};

export const clearHistory = async (req, res) => {
    try {
        const userId = userIdOf(req);
        const { projectId } = req.query;

        if (!userId || !projectId) {
            return res.status(400).json({
                success: false,
                message: "projectId is required",
            });
        }

        await ChatMessage.deleteMany({ user: userId, project: projectId });

        return res.status(200).json({ success: true });
    } catch (error) {
        console.error("CLEAR AI HISTORY ERROR:", error);
        return res.status(500).json({
            success: false,
            message: "Could not clear chat history",
        });
    }
};

export const chat = async (req, res) => {
    const userId = userIdOf(req);

    try {
        const { projectId, message, history } = req.body || {};
        const prompt = typeof message === "string" ? message.trim() : "";

        if (!userId) {
            return res.status(401).json({ success: false, message: "Unauthorized" });
        }

        if (!projectId || !prompt) {
            return res.status(400).json({
                success: false,
                message: "projectId and message are required",
            });
        }

        if (prompt.length > MAX_MESSAGE_LENGTH) {
            return res.status(400).json({
                success: false,
                message: `Your message is too long (max ${MAX_MESSAGE_LENGTH} characters).`,
            });
        }

        if (!process.env.GROQ_API_KEY && !process.env.OPENROUTER_API_KEY) {
            return res.status(503).json({
                success: false,
                message: "The AI service is not configured. Add GROQ_API_KEY or OPENROUTER_API_KEY to enable it.",
            });
        }

        const project = await Project.findOne({ _id: projectId, owner: userId });
        if (!project) {
            return res.status(404).json({
                success: false,
                message: "Project not found",
            });
        }

        const charged = await deductCredits(userId, AI_CREDIT_COST);
        if (!charged) {
            return res.status(402).json({
                success: false,
                message: `You need ${AI_CREDIT_COST} ${AI_CREDIT_COST === 1 ? "credit" : "credits"} to send a message. Add credits from the Plans page.`,
            });
        }

        await syncSessionCredits(req, charged);

        res.status(200);
        res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
        res.setHeader("Cache-Control", "no-cache, no-transform");
        res.setHeader("Connection", "keep-alive");
        res.setHeader("X-Accel-Buffering", "no");
        res.flushHeaders?.();

        const abortController = new AbortController();
        const usedTools = new Set();
        let finished = false;

        const emit = (event) => {
            if (finished || res.writableEnded) return;
            if (event.type === "tool" && Array.isArray(event.tools)) {
                for (const tool of event.tools) {
                    if (tool?.name) usedTools.add(tool.name);
                }
            }

            try {
                res.write(`data: ${JSON.stringify(event)}\n\n`);
            } catch (error) {
                console.error("AI stream write failed:", error.message);
            }
        };

        req.on("close", () => {
            if (!finished) abortController.abort();
        });

        emit({ type: "status", content: "Reading your project…" });

        const workspace = await createWorkspace({
            projectId,
            ownerId: userId,
            projectName: project.name,
        });

        await ChatMessage.create({
            user: userId,
            project: projectId,
            role: "user",
            content: prompt,
        });

        const tree = await workspace.treeText();
        const messages = [
            new SystemMessage(
                buildSystemPrompt({
                    projectName: project.name,
                    rootName: workspace.rootName,
                    tree,
                })
            ),
            ...sanitizeHistory(history).map((item) =>
                item.role === "user"
                    ? new HumanMessage(item.content)
                    : new AIMessage(item.content)
            ),
            new HumanMessage(prompt),
        ];

        const result = await runAgent({
            messages,
            workspace,
            emit,
            signal: abortController.signal,
        });

        const tools = [...usedTools];

        if (!abortController.signal.aborted) {
            await ChatMessage.create({
                user: userId,
                project: projectId,
                role: "assistant",
                content: result.content,
                tools,
            });

            emit({
                type: "done",
                content: result.content,
                credits: charged.credits,
                tools: tools.map((name) => ({ name })),
            });
        }

        finished = true;
        res.end();
    } catch (error) {
        console.error("AI CHAT ERROR:", error);

        if (res.headersSent) {
            if (!res.writableEnded) {
                res.write(
                    `data: ${JSON.stringify({
                        type: "error",
                        content:
                            error?.message ||
                            "The AI request failed. Please try again in a moment.",
                    })}\n\n`
                );
                res.end();
            }
            return;
        }

        const notEnoughCredits = /insufficient|credit/i.test(error?.message || "");
        return res.status(notEnoughCredits ? 402 : 500).json({
            success: false,
            message:
                error?.message ||
                "The AI request failed. Please try again in a moment.",
        });
    }
};

export const getCredits = async (req, res) => {
    const user = req.user;

    return res.status(200).json({
        success: true,
        data: creditSnapshot(user),
        cost: AI_CREDIT_COST,
    });
};
