import { AIMessage, ToolMessage } from "@langchain/core/messages";

/**
 * Groq's free tier allows 8,000 tokens per minute, and every agent step used to
 * re-send the complete text of every file written so far. On a three-file build
 * that pushes the second step over the whole minute's budget, so the request is
 * rejected until the budget refills.
 *
 * Compaction keeps the conversation shape (paths, tool calls, tool results and
 * the workspace tree) but replaces file bodies from earlier steps with a short
 * preview, so one build fits inside a single minute. The model can always call
 * read_file when it needs a file's real content again.
 */
const PREVIEW_CHARS = 200;
const TOOL_RESULT_LIMIT = 6000;
const KEEP_TOOL_RESULTS = 4;

const NOTE = "(file body not resent to save tokens — call read_file to see it again)";

const compactArgs = (args) => {
    if (!args || typeof args !== "object") return args;

    const content = args.content;
    if (typeof content !== "string" || content.length <= PREVIEW_CHARS * 2) return args;

    const preview = content.slice(0, PREVIEW_CHARS).replace(/\s+/g, " ").trim();

    return {
        ...args,
        content: `${NOTE}\nStart of the file: ${preview}…`,
    };
};

const compactAssistant = (message) => {
    const calls = Array.isArray(message?.tool_calls) ? message.tool_calls : [];
    if (!calls.length) return message;

    let changed = false;
    const toolCalls = calls.map((call) => {
        const args = call?.args || {};
        const compacted = compactArgs(args);
        if (compacted === args) return call;

        changed = true;
        return { ...call, args: compacted };
    });

    if (!changed) return message;

    return new AIMessage({
        id: message.id,
        content: message.content ?? "",
        tool_calls: toolCalls,
        invalid_tool_calls: message.invalid_tool_calls || [],
        additional_kwargs: message.additional_kwargs || {},
        response_metadata: message.response_metadata || {},
    });
};

const isToolMessage = (message) =>
    message instanceof ToolMessage || message?._getType?.() === "tool";

export const compactForModel = (messages = []) => {
    const toolIndexes = messages
        .map((message, index) => (isToolMessage(message) ? index : -1))
        .filter((index) => index >= 0);

    // Recent tool output stays whole (a read_file result the model is still
    // working from); only older, large results are trimmed.
    const keepFrom =
        toolIndexes.length > KEEP_TOOL_RESULTS
            ? toolIndexes[toolIndexes.length - KEEP_TOOL_RESULTS]
            : 0;

    return messages.map((message, index) => {
        if (index < keepFrom && isToolMessage(message)) {
            const text = typeof message.content === "string" ? message.content : "";

            if (text.length > TOOL_RESULT_LIMIT) {
                return new ToolMessage({
                    id: message.id,
                    content: `${text.slice(0, TOOL_RESULT_LIMIT)}\n[older output trimmed]`,
                    name: message.name,
                    tool_call_id: message.tool_call_id,
                });
            }
        }

        return compactAssistant(message);
    });
};
