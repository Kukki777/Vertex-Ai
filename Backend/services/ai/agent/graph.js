import { Annotation, END, START, StateGraph, messagesStateReducer } from "@langchain/langgraph";
import { AIMessage, ToolMessage } from "@langchain/core/messages";
import { ChatOpenRouter } from "@langchain/openrouter";
import { ChatOpenAI } from "@langchain/openai";
import { TOOL_DEFINITIONS, runTool } from "./tools.js";
import { compactForModel } from "./compact.js";

const DEFAULT_GROQ_MODEL = "openai/gpt-oss-120b";
const DEFAULT_OPENROUTER_MODEL = "nvidia/nemotron-3.5-lightning:free";
const DEFAULT_FALLBACKS =
    `${DEFAULT_OPENROUTER_MODEL},openrouter/free,openrouter:deepseek/deepseek-chat-v3.1`;
const MAX_TOKENS = Number(process.env.AI_MAX_TOKENS) || 16384;
// OpenRouter pre-checks max_tokens against the account balance, so a small
// balance rejects large reservations instead of just truncating the reply.
const OPENROUTER_MAX_TOKENS = Number(process.env.AI_OPENROUTER_MAX_TOKENS) || 8000;
const MAX_ATTEMPTS = 4;

const groqAvailable = () => Boolean(process.env.GROQ_API_KEY);
const openRouterAvailable = () => Boolean(process.env.OPENROUTER_API_KEY);

// "groq:openai/gpt-oss-120b" pins the provider. An unprefixed ":free" id can
// only live on OpenRouter, every other id goes to Groq when its key exists.
const parseEntry = (entry) => {
    const value = String(entry || "").trim();
    if (!value) return null;

    const pinned = value.match(/^(groq|openrouter):(.+)$/i);
    if (pinned) {
        return { provider: pinned[1].toLowerCase(), model: pinned[2].trim() };
    }

    if (/:free$/i.test(value) || value === "openrouter/free") {
        return { provider: "openrouter", model: value };
    }

    return { provider: groqAvailable() ? "groq" : "openrouter", model: value };
};

const modelChain = () => {
    const primary = process.env.AI_MODEL
        || (groqAvailable() ? DEFAULT_GROQ_MODEL : DEFAULT_OPENROUTER_MODEL);
    const fallbacks = process.env.AI_FALLBACK_MODELS || DEFAULT_FALLBACKS;

    const entries = [primary, ...fallbacks.split(",")]
        .map(parseEntry)
        .filter(Boolean)
        .filter(({ provider }) =>
            provider === "groq" ? groqAvailable() : openRouterAvailable()
        );

    const seen = new Set();
    return entries.filter(({ provider, model }) => {
        const key = `${provider}:${model}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
};

export const createModel = (provider, id) => {
    if (provider === "groq") {
        return new ChatOpenAI({
            model: id,
            apiKey: process.env.GROQ_API_KEY,
            temperature: 0.2,
            maxTokens: MAX_TOKENS,
            configuration: {
                baseURL: process.env.GROQ_BASE_URL || "https://api.groq.com/openai/v1",
            },
            // Hidden reasoning tokens are billed against the free token budget.
            // "low" is fastest but produces thin UIs, so default to medium.
            ...(/gpt-oss/i.test(id)
                ? { modelKwargs: { reasoning_effort: process.env.AI_REASONING_EFFORT || "medium" } }
                : {}),
        });
    }

    return new ChatOpenRouter({
        apiKey: process.env.OPENROUTER_API_KEY,
        model: id,
        temperature: 0.2,
        maxTokens: OPENROUTER_MAX_TOKENS,
        ...(process.env.OPENROUTER_BASE_URL
            ? { baseURL: process.env.OPENROUTER_BASE_URL }
            : {}),
    });
};

// Groq reports a drained per-minute budget as 413 "Request too large", so
// token-per-minute messages have to count as a retryable rate limit too.
const isRateLimit = (error) =>
    /rate limit|\b429\b|\b413\b|too many requests|request too large|tokens per minute/i.test(
        String(error?.message || "")
    );

// OpenRouter's free models cap at 50 requests a day. Retrying that is pointless:
// the budget only refills at midnight, so move to the next model immediately.
const isDailyQuota = (error) =>
    /per-day|per day|daily|free-models-per-day/i.test(String(error?.message || ""));

const retryDelayMs = (error) => {
    const message = String(error?.message || "");
    const seconds = message.match(/try again in ([\d.]+)\s*s/i);
    if (seconds) return Math.min(Math.ceil(Number(seconds[1]) * 1000) + 300, 30000);

    const header =
        error?.headers?.["retry-after"] || error?.response?.headers?.["retry-after"];
    if (header) return Math.min(Number(header) * 1000 + 300, 30000);

    return 5000;
};

const AgentState = Annotation.Root({
    messages: Annotation({
        reducer: messagesStateReducer,
        default: () => [],
    }),
});

const textOf = (content) => {
    if (typeof content === "string") return content;
    if (Array.isArray(content)) {
        return content
            .map((part) => (typeof part === "string" ? part : part?.text || ""))
            .join("");
    }
    return "";
};

const toolCallsOf = (message) => {
    try {
        if (Array.isArray(message?.tool_calls) && message.tool_calls.length) {
            return message.tool_calls;
        }
    } catch {
        return [];
    }

    const raw = message?.additional_kwargs?.tool_calls;
    if (!Array.isArray(raw)) return [];

    return raw
        .map((call) => {
            try {
                return {
                    name: call?.function?.name,
                    args: JSON.parse(call?.function?.arguments || "{}"),
                    id: call?.id,
                };
            } catch {
                return null;
            }
        })
        .filter((call) => call?.name);
};

const streamCompletion = async ({ models, messages, tools, emit, signal }) => {
    let lastError = null;

    if (!models.length) {
        throw new Error("No AI provider configured. Add GROQ_API_KEY or OPENROUTER_API_KEY.");
    }

    for (const entry of models) {
        const label = `${entry.provider}/${entry.model}`;

        for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
            const model = createModel(entry.provider, entry.model);
            let accumulated = null;
            let emitted = false;

            try {
                const stream = await model.bindTools(tools).stream(messages, { signal });

                for await (const chunk of stream) {
                    accumulated = accumulated ? accumulated.concat(chunk) : chunk;
                    const text = textOf(chunk?.content);
                    if (text) {
                        emitted = true;
                        emit({ type: "token", content: text });
                    }
                }

                if (!accumulated) {
                    throw new Error(`${label} returned an empty response`);
                }

                return new AIMessage({
                    content: accumulated.content ?? "",
                    tool_calls: toolCallsOf(accumulated),
                    additional_kwargs: accumulated.additional_kwargs || {},
                });
            } catch (error) {
                lastError = error;
                if (emitted || signal?.aborted) throw error;

                const canRetry = isRateLimit(error) && !isDailyQuota(error) && attempt < MAX_ATTEMPTS - 1;
                if (!canRetry) break;

                // The free tier refills its budget continuously, so wait longer
                // on each attempt instead of polling every few seconds.
                const wait = Math.min(Math.max(retryDelayMs(error), 5000) * 2 ** attempt, 30000);
                console.error(`AI model ${label} rate limited, retrying in ${Math.round(wait / 1000)}s`);
                emit({
                    type: "status",
                    content: `Free token budget reached, retrying in ${Math.ceil(wait / 1000)}s…`,
                });
                await new Promise((resolve) => setTimeout(resolve, wait));
            }
        }

        console.error(`AI model ${label} failed:`, lastError?.message || lastError);
    }

    if (lastError && isRateLimit(lastError)) {
        throw new Error(
            "The AI free tier is out of tokens right now. Wait about a minute and send the message again."
        );
    }

    throw lastError || new Error("No AI model could answer this request");
};

const agentNode = async (state, config) => {
    const emit = config?.configurable?.emit || (() => {});
    const signal = config?.configurable?.signal;
    const models = config?.configurable?.models || modelChain();

    emit({ type: "status", content: "Thinking…" });

    const message = await streamCompletion({
        models,
        // Earlier file bodies are stubbed so a multi-file build stays inside the
        // provider's per-minute token budget.
        messages: compactForModel(state.messages),
        tools: TOOL_DEFINITIONS,
        emit,
        signal,
    });

    return { messages: [message] };
};

const toolsNode = async (state, config) => {
    const workspace = config?.configurable?.workspace;
    const emit = config?.configurable?.emit || (() => {});
    const signal = config?.configurable?.signal;

    const last = state.messages[state.messages.length - 1];
    const calls = toolCallsOf(last);

    if (!workspace || !calls.length) return { messages: [] };

    emit({
        type: "tool",
        tools: calls.map((call) => ({ name: call.name, args: call.args })),
    });
    emit({ type: "status", content: "Updating your files…" });

    const results = [];

    for (const call of calls) {
        if (signal?.aborted) break;

        let content;
        try {
            content = await runTool(workspace, call.name, call.args || {});
        } catch (error) {
            content = `Error: ${error.message}`;
        }

        results.push(
            new ToolMessage({
                content: String(content),
                tool_call_id: call.id || call.name,
                name: call.name,
            })
        );
    }

    return { messages: results };
};

const hasToolCalls = (state) => {
    const last = state.messages[state.messages.length - 1];
    return toolCallsOf(last).length > 0;
};

const workflow = new StateGraph(AgentState)
    .addNode("agent", agentNode)
    .addNode("tools", toolsNode)
    .addEdge(START, "agent")
    .addConditionalEdges("agent", (state) => (hasToolCalls(state) ? "tools" : END), [
        "tools",
        END,
    ])
    .addEdge("tools", "agent");

export const agentGraph = workflow.compile();

export const runAgent = async ({ messages, workspace, emit, signal }) => {
    const state = await agentGraph.invoke(
        { messages },
        {
            configurable: {
                workspace,
                emit,
                signal,
                models: modelChain(),
            },
            recursionLimit: 40,
            signal,
        }
    );

    const last = state.messages[state.messages.length - 1];
    const content = textOf(last?.content).trim();

    return {
        content: content || "I finished updating your project.",
        messages: state.messages,
    };
};
