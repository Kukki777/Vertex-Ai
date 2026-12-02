import { useEffect, useRef, useState } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { io } from "socket.io-client";
import "@xterm/xterm/css/xterm.css";

const terminalUrl = () =>
    import.meta.env.VITE_TERMINAL_URL ||
    (import.meta.env.DEV ? "http://localhost:3005" : window.location.origin);

const STATUS_LABELS = {
    connecting: "Connecting…",
    ready: "",
    exited: "Process exited",
    error: "Terminal error",
    unavailable: "Terminal server unavailable",
    disconnected: "Terminal disconnected",
};

function Terminal({ projectId }) {
    const containerRef = useRef(null);
    const [status, setStatus] = useState("connecting");
    const [mode, setMode] = useState("pty");

    useEffect(() => {
        const container = containerRef.current;
        if (!container) return undefined;

        const terminal = new XTerm({
            cursorBlink: true,
            fontSize: 13,
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, "Cascadia Code", monospace',
            theme: {
                background: "#0d0d10",
                foreground: "#d4d4d8",
                cursor: "#38bdf8",
            },
        });

        const fitAddon = new FitAddon();
        terminal.loadAddon(fitAddon);
        terminal.open(container);
        fitAddon.fit();

        const socket = io(terminalUrl(), {
            withCredentials: true,
            transports: ["websocket", "polling"],
            reconnectionAttempts: 2,
        });

        let currentMode = "pty";
        let line = "";

        const prompt = () => terminal.write("\r\n\u001B[38;5;39m$\u001B[0m ");

        const fit = () => {
            try {
                fitAddon.fit();
                socket.emit("terminal:resize", { cols: terminal.cols, rows: terminal.rows });
            } catch {
                // The panel can be hidden while resizing.
            }
        };

        socket.on("connect", () => {
            setStatus("connecting");
            socket.emit("terminal:create", { projectId });
        });

        socket.on("terminal:ready", (payload) => {
            currentMode = payload?.mode || "pty";
            setMode(currentMode);
            setStatus("ready");
            fit();
            terminal.focus();
            if (currentMode === "command") prompt();
        });

        socket.on("terminal:data", (data) => terminal.write(data));

        socket.on("terminal:command-end", () => {
            if (currentMode === "command") prompt();
        });

        socket.on("terminal:exit", (code) => {
            terminal.writeln(`\r\n[process exited with code ${code}]`);
            setStatus("exited");
        });

        socket.on("terminal:error", (message) => {
            terminal.writeln(`\r\n[${message}]`);
            setStatus("error");
        });

        socket.on("connect_error", () => setStatus("unavailable"));

        socket.on("disconnect", () => {
            terminal.writeln("\r\n[terminal disconnected]");
            setStatus("disconnected");
        });

        const dataListener = terminal.onData((data) => {
            if (currentMode === "pty") {
                socket.emit("terminal:input", data);
                return;
            }

            for (const character of data) {
                if (character === "\r" || character === "\n") {
                    terminal.write("\r\n");
                    socket.emit("terminal:command", line);
                    line = "";
                } else if (character === "\u007f") {
                    if (line.length) {
                        line = line.slice(0, -1);
                        terminal.write("\b \b");
                    }
                } else if (character === "\u0003") {
                    line = "";
                    prompt();
                } else if (character >= " ") {
                    line += character;
                    terminal.write(character);
                }
            }
        });

        window.addEventListener("resize", fit);

        return () => {
            window.removeEventListener("resize", fit);
            dataListener.dispose();
            socket.disconnect();
            terminal.dispose();
        };
    }, [projectId]);

    return (
        <div className="relative h-full w-full bg-[#0d0d10]">
            <div ref={containerRef} className="h-full w-full px-2 py-1" />
            <div className="pointer-events-none absolute bottom-1 right-2 flex items-center gap-2 text-[10px] uppercase tracking-wide text-zinc-600">
                {mode === "command" && status === "ready" && <span>command mode</span>}
                {STATUS_LABELS[status] && <span>{STATUS_LABELS[status]}</span>}
            </div>
        </div>
    );
}

export default Terminal;
