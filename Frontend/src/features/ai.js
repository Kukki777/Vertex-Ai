import { api } from "../utils/axios";

const baseURL = api.defaults.baseURL || "";

const errorMessage = async (response) => {
    try {
        const data = await response.json();
        return data?.message || `Request failed with status ${response.status}`;
    } catch {
        return `Request failed with status ${response.status}`;
    }
};

export const getChatHistory = async (projectId) => {
    const { data } = await api.get(
        `/api/ai/history?projectId=${encodeURIComponent(projectId)}`
    );

    return Array.isArray(data?.data) ? data.data : [];
};

export const clearChatHistory = async (projectId) => {
    await api.delete(`/api/ai/history?projectId=${encodeURIComponent(projectId)}`);
};

/**
 * Streams the agent response as server-sent events.
 * Events: status, token, tool, done, error.
 */
export const streamChat = async ({ projectId, message, history = [], onEvent, signal }) => {
    const response = await fetch(`${baseURL}/api/ai/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ projectId, message, history }),
        signal,
    });

    if (!response.ok) {
        throw new Error(await errorMessage(response));
    }

    if (!response.body) {
        throw new Error("Streaming is not supported in this browser.");
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split("\n\n");
        buffer = frames.pop() ?? "";

        for (const frame of frames) {
            const line = frame.split("\n").find((part) => part.startsWith("data:"));

            if (!line) continue;

            try {
                onEvent?.(JSON.parse(line.slice(5).trim()));
            } catch {
                // Ignore malformed frames so one bad chunk cannot kill the stream.
            }
        }
    }
};
