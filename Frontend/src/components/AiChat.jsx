import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Loader2, Send, Sparkles, Wrench, X } from "lucide-react";
import { useDispatch } from "react-redux";
import { clearChatHistory, getChatHistory, streamChat } from "../features/ai";
import { setCredits } from "../redux/userSlice";

const storageKey = (projectId) => (projectId ? `vertex-ai-chat:${projectId}` : null);

const readLocalMessages = (projectId) => {
    if (!projectId) return [];

    try {
        const raw = localStorage.getItem(storageKey(projectId));
        const parsed = raw ? JSON.parse(raw) : null;

        return Array.isArray(parsed)
            ? parsed.map((message) => ({
                  ...message,
                  streaming: false,
                  tools: message.tools || [],
              }))
            : [];
    } catch {
        return [];
    }
};

function AiChat({ projectId, tree = [], reloadTree, onClose }) {
    const [messages, setMessages] = useState(() => readLocalMessages(projectId));
    const [prompt, setPrompt] = useState("");
    const [sending, setSending] = useState(false);
    const [error, setError] = useState("");
    const scrollRef = useRef(null);
    const abortRef = useRef(null);
    const dispatch = useDispatch();

    const key = storageKey(projectId);

    useEffect(() => {
        if (!key || messages.length === 0) return;

        const persisted = messages
            .filter((message) => !message.streaming)
            .map(({ role, content, tools }) => ({ role, content, tools: tools || [] }));

        try {
            localStorage.setItem(key, JSON.stringify(persisted));
        } catch {
            // Storage can be full or disabled; the server keeps the history anyway.
        }
    }, [messages, key]);

    useEffect(() => {
        if (!projectId) return undefined;

        let cancelled = false;

        (async () => {
            try {
                const history = await getChatHistory(projectId);
                if (cancelled || history.length === 0) return;

                setMessages((current) =>
                    current.length >= history.length
                        ? current
                        : history.map((message) => ({
                              ...message,
                              streaming: false,
                              tools: message.tools || [],
                          }))
                );
            } catch {
                // A missing server history is fine: local storage still works.
            }
        })();

        return () => {
            cancelled = true;
        };
    }, [projectId]);

    useEffect(() => {
        const element = scrollRef.current;
        if (element) element.scrollTop = element.scrollHeight;
    }, [messages, sending]);

    useEffect(() => () => abortRef.current?.abort(), []);

    const updateLast = (patch) => {
        setMessages((current) =>
            current.map((message, index) =>
                index === current.length - 1 && message.role === "assistant"
                    ? { ...message, ...patch }
                    : message
            )
        );
    };

    const clearChat = () => {
        setMessages([]);
        setError("");
        if (key) localStorage.removeItem(key);
        if (projectId) clearChatHistory(projectId).catch(() => {});
    };

    const send = async () => {
        const content = prompt.trim();
        if (!content || sending || !projectId) return;

        const history = messages
            .filter((message) => message.content?.trim())
            .map(({ role, content: text }) => ({ role, content: text }));

        setError("");
        setPrompt("");
        setSending(true);
        setMessages((current) => [
            ...current,
            { role: "user", content },
            { role: "assistant", content: "", tools: [], streaming: true },
        ]);

        const controller = new AbortController();
        abortRef.current = controller;

        try {
            await streamChat({
                projectId,
                message: content,
                history,
                signal: controller.signal,
                onEvent: (event) => {
                    if (event.type === "tool") {
                        const names = (event.tools || []).map((tool) => tool.name);
                        setMessages((current) =>
                            current.map((message, index) =>
                                index === current.length - 1 && message.role === "assistant"
                                    ? {
                                          ...message,
                                          tools: [...new Set([...(message.tools || []), ...names])],
                                          progress: names.length
                                              ? `Working with ${names.join(", ")}…`
                                              : message.progress,
                                      }
                                    : message
                            )
                        );
                    }

                    if (event.type === "status") {
                        updateLast({ progress: event.content || "Working…" });
                    }

                    if (event.type === "token") {
                        setMessages((current) =>
                            current.map((message, index) =>
                                index === current.length - 1 && message.role === "assistant"
                                    ? { ...message, content: `${message.content || ""}${event.content}` }
                                    : message
                            )
                        );
                    }

                    if (event.type === "message") {
                        updateLast({ content: event.content });
                    }

                    if (event.type === "done") {
                        updateLast({
                            content: event.content || "Project completed.",
                            streaming: false,
                            progress: "",
                        });

                        if (typeof event.credits === "number") {
                            dispatch(setCredits(event.credits));
                        }
                    }

                    if (event.type === "error") {
                        updateLast({ streaming: false, progress: "" });
                        setError(event.content || "The AI request failed.");
                    }
                },
            });

            await reloadTree?.();
        } catch (requestError) {
            if (requestError.name !== "AbortError") {
                setError(requestError.message || "Could not reach the AI service.");
            }
            updateLast({ streaming: false });
        } finally {
            setSending(false);
            abortRef.current = null;
        }
    };

    return (
        <div className="flex min-h-0 w-80 shrink-0 flex-col border-l border-white/[0.06] bg-[#111113]/90 backdrop-blur-xl">
            <div className="flex h-10 shrink-0 items-center justify-between border-b border-white/[0.06] px-3">
                <span className="text-xs font-semibold tracking-wider text-zinc-400">VertexAI Chat</span>
                <div className="flex items-center gap-2">
                    {sending && (
                        <span className="flex items-center gap-1 text-[10px] text-sky-400">
                            <Loader2 size={11} className="animate-spin" />
                            Working
                        </span>
                    )}
                    {messages.length > 0 && (
                        <button
                            onClick={clearChat}
                            className="rounded px-1.5 py-0.5 text-[10px] text-zinc-500 transition-colors hover:bg-white/[0.06] hover:text-zinc-300"
                            title="Clear this project's chat"
                        >
                            New chat
                        </button>
                    )}
                    {onClose && (
                        <button
                            type="button"
                            onClick={onClose}
                            aria-label="Close chat"
                            className="rounded p-1 text-zinc-500 hover:bg-white/10 hover:text-white"
                        >
                            <X size={14} />
                        </button>
                    )}
                </div>
            </div>

            <div ref={scrollRef} className="flex-1 space-y-3 overflow-y-auto p-3 [scrollbar-width:thin]">
                {messages.length === 0 && (
                    <div className="mt-10 text-center">
                        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-white/[0.06] bg-white/[0.02]">
                            <Sparkles size={22} className="text-zinc-600" />
                        </div>
                        <p className="text-sm font-medium text-zinc-400">What do you want to build?</p>
                        <p className="mt-1.5 text-xs text-zinc-600">Ask me to create or modify files.</p>
                    </div>
                )}

                {messages.map((message, index) => (
                    <div
                        key={`${index}-${message.role}`}
                        className={
                            message.role === "user"
                                ? "ml-auto w-fit max-w-[85%] rounded-xl rounded-br-sm bg-sky-500/15 px-3 py-2 text-[12.5px] leading-relaxed text-sky-100"
                                : "w-fit max-w-full rounded-xl rounded-bl-sm border border-white/[0.06] bg-white/[0.03] px-3 py-2 text-[12.5px] leading-relaxed text-zinc-300"
                        }
                    >
                        {message.role === "assistant" && message.tools?.length > 0 && (
                            <div className="mb-2 flex flex-wrap gap-1">
                                {message.tools.map((tool) => (
                                    <span
                                        key={tool}
                                        className="flex items-center gap-1 rounded-md bg-white/[0.04] px-1.5 py-0.5 text-[10px] text-zinc-500"
                                    >
                                        <Wrench size={9} />
                                        {tool}
                                    </span>
                                ))}
                            </div>
                        )}

                        {message.role === "assistant" && message.streaming && message.progress && (
                            <p className="mb-1 text-[10.5px] text-sky-400/80">{message.progress}</p>
                        )}

                        <AnimatePresence initial={false}>
                            {message.content ? (
                                <motion.p
                                    initial={{ opacity: 0 }}
                                    animate={{ opacity: 1 }}
                                    className="whitespace-pre-wrap break-words"
                                >
                                    {message.content}
                                </motion.p>
                            ) : message.role === "assistant" && message.streaming ? (
                                <motion.span
                                    initial={{ opacity: 0 }}
                                    animate={{ opacity: 1 }}
                                    className="flex items-center gap-2 text-[11.5px] text-zinc-500"
                                >
                                    <Loader2 size={12} className="animate-spin" />
                                    {message.tools?.length ? "Editing files..." : "Thinking..."}
                                </motion.span>
                            ) : null}
                        </AnimatePresence>
                    </div>
                ))}

                {error && (
                    <p
                        role="alert"
                        className="rounded-lg border border-red-500/20 bg-red-500/10 px-2.5 py-2 text-[11.5px] leading-relaxed text-red-300"
                    >
                        {error}
                    </p>
                )}
            </div>

            <div className="border-t border-white/[0.06] p-3">
                <div className="flex items-end gap-2 rounded-lg border border-white/[0.08] bg-white/[0.03] p-2 transition-colors focus-within:border-sky-400/40">
                    <textarea
                        value={prompt}
                        onChange={(event) => setPrompt(event.target.value)}
                        onKeyDown={(event) => {
                            if (event.key === "Enter" && !event.shiftKey) {
                                event.preventDefault();
                                send();
                            }
                        }}
                        placeholder="Ask me to create or modify files..."
                        className="flex-1 resize-none rounded-md bg-transparent text-[13px] text-zinc-200 placeholder:text-zinc-500 outline-none"
                        rows={2}
                        disabled={sending}
                    />
                    <motion.button
                        whileHover={{ scale: 1.03 }}
                        whileTap={{ scale: 0.97 }}
                        onClick={send}
                        disabled={sending || !prompt.trim()}
                        title="Send"
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-gradient-to-b from-sky-500 to-sky-600 text-white shadow-[0_1px_0_rgba(255,255,255,0.2)_inset] transition-opacity hover:from-sky-400 hover:to-sky-500 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                        <Send size={14} />
                    </motion.button>
                </div>
            </div>
        </div>
    );
}

export default AiChat;
