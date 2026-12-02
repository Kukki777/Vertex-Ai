import express from "express";
import dotenv from "dotenv";
dotenv.config();

import http from "http";
import path from "path";
import fs from "fs/promises";
import { spawn } from "child_process";
import { Server } from "socket.io";
import { redis } from "../../gateway/shared/redis/redis.js";
import { connectMongo } from "../../shared/mongo.js";
import Project from "../project/models/project.model.js";
import { materializeWorkspace } from "./workspace.js";

const PORT = Number(process.env.PORT) || 3005;
const COMMAND_TIMEOUT = 120000;

const app = express();
const server = http.createServer(app);

const allowedOrigins = (process.env.FRONTEND_ORIGIN || "http://localhost:5173")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

const io = new Server(server, {
    cors: { origin: allowedOrigins, credentials: true },
    maxHttpBufferSize: 1e6,
});

app.get("/health", (_req, res) => res.status(200).json({ status: "ok" }));
app.get("/", (_req, res) => res.send("Hello from terminal service"));

const parseCookies = (header = "") => {
    const cookies = {};

    for (const part of String(header).split(";")) {
        const index = part.indexOf("=");
        if (index === -1) continue;

        const key = part.slice(0, index).trim();
        const value = part.slice(index + 1).trim();

        if (key) cookies[key] = decodeURIComponent(value);
    }

    return cookies;
};

io.use(async (socket, next) => {
    try {
        const { sessionId } = parseCookies(socket.handshake.headers.cookie);

        if (!sessionId) return next(new Error("Unauthorized"));

        const raw = await redis.get(`session-${sessionId}`);
        if (!raw) return next(new Error("Unauthorized"));

        socket.data.user = typeof raw === "string" ? JSON.parse(raw) : raw;
        next();
    } catch (error) {
        console.error("Terminal auth error:", error);
        next(new Error("Unauthorized"));
    }
});

const shellFor = (command) => {
    if (process.platform === "win32") {
        return {
            file: "powershell.exe",
            args: ["-NoProfile", "-NonInteractive", "-Command", command],
        };
    }

    return { file: "/bin/bash", args: ["-lc", command] };
};

const runCommand = (socket, state, command) =>
    new Promise((resolve) => {
        const { file, args } = shellFor(command);
        let child;

        try {
            child = spawn(file, args, {
                cwd: state.cwd,
                env: { ...process.env, TERM: "xterm-256color" },
            });
        } catch (error) {
            socket.emit("terminal:data", `\r\n${error.message}\r\n`);
            socket.emit("terminal:error", error.message);
            resolve();
            return;
        }

        state.child = child;
        const timeout = setTimeout(() => {
            socket.emit("terminal:data", "\r\n[command timed out]\r\n");
            child.kill("SIGKILL");
        }, COMMAND_TIMEOUT);

        child.stdout.on("data", (chunk) => {
            socket.emit("terminal:data", chunk.toString("utf8").replace(/\n/g, "\r\n"));
        });

        child.stderr.on("data", (chunk) => {
            socket.emit("terminal:data", chunk.toString("utf8").replace(/\n/g, "\r\n"));
        });

        child.on("error", (error) => {
            socket.emit("terminal:data", `\r\n${error.message}\r\n`);
        });

        child.on("close", () => {
            clearTimeout(timeout);
            state.child = null;
            socket.emit("terminal:command-end");
            resolve();
        });
    });

const changeDirectory = async (socket, state, target) => {
    const next = target
        ? path.resolve(state.cwd, target.replace(/^~$/, process.env.HOME || state.cwd))
        : process.env.HOME || state.workspace;

    try {
        const stat = await fs.stat(next);
        if (!stat.isDirectory()) {
            socket.emit("terminal:data", `\r\ncd: not a directory: ${target}\r\n`);
        } else {
            state.cwd = next;
        }
    } catch {
        socket.emit("terminal:data", `\r\ncd: no such file or directory: ${target}\r\n`);
    }

    socket.emit("terminal:command-end");
};

io.on("connection", (socket) => {
    const state = {
        ready: false,
        busy: false,
        cwd: null,
        workspace: null,
        child: null,
    };

    socket.on("terminal:create", async ({ projectId } = {}) => {
        if (!projectId) {
            socket.emit("terminal:error", "A projectId is required");
            return;
        }

        try {
            const user = socket.data.user;
            const project = await Project.findOne({ _id: projectId, owner: user?._id });

            if (!project) {
                socket.emit("terminal:error", "Project not found");
                return;
            }

            socket.emit("terminal:data", "Preparing workspace…\r\n");

            const workspace = await materializeWorkspace({
                projectId,
                ownerId: user._id,
            });

            state.workspace = workspace;
            state.cwd = workspace;
            state.ready = true;

            socket.emit("terminal:ready", { mode: "command", cwd: workspace });
        } catch (error) {
            console.error("TERMINAL CREATE ERROR:", error);
            socket.emit("terminal:error", "Could not prepare the workspace");
        }
    });

    socket.on("terminal:command", async (command) => {
        const value = String(command || "").trim();

        if (!state.ready) {
            socket.emit("terminal:error", "Terminal is not ready yet");
            return;
        }

        if (!value) {
            socket.emit("terminal:command-end");
            return;
        }

        if (state.busy) {
            socket.emit("terminal:data", "\r\nA command is already running.\r\n");
            socket.emit("terminal:command-end");
            return;
        }

        if (value === "clear" || value === "cls") {
            socket.emit("terminal:data", "\u001b[2J\u001b[3J\u001b[H");
            socket.emit("terminal:command-end");
            return;
        }

        const cdMatch = value.match(/^cd(?:\s+(.+))?$/);
        if (cdMatch) {
            await changeDirectory(socket, state, cdMatch[1]?.trim());
            return;
        }

        state.busy = true;
        await runCommand(socket, state, value);
        state.busy = false;
    });

    socket.on("terminal:input", (data) => {
        // Raw pty mode is not available on this host; the browser uses command mode.
        if (state.ready && state.child && typeof data === "string") {
            state.child.stdin?.write(data);
        }
    });

    socket.on("terminal:resize", () => {
        // Command mode has no pty to resize.
    });

    socket.on("disconnect", () => {
        state.child?.kill("SIGKILL");
    });
});

const start = async () => {
    try {
        // The terminal reads files and projects, so open both up front instead of
        // letting the first socket connect hit Mongoose's 10s buffering timeout.
        await Promise.all([
            connectMongo("FILE_MONGODB_URI"),
            connectMongo("PROJECT_MONGODB_URI"),
        ]);
        console.log("Connected to MongoDB");
    } catch (error) {
        console.error("MongoDB connection failed:", error.message);
    }

    server.listen(PORT, () => {
        console.log(`Terminal service listening on port ${PORT}`);
    });
};

start();
