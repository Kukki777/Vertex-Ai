import mongoose from "mongoose";
import { getMongoConnection } from "../../../shared/mongo.js";

const chatMessageSchema = new mongoose.Schema(
    {
        user: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
            index: true,
        },
        project: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Project",
            required: true,
            index: true,
        },
        role: {
            type: String,
            enum: ["user", "assistant"],
            required: true,
        },
        content: {
            type: String,
            default: "",
        },
        tools: {
            type: [String],
            default: [],
        },
    },
    { timestamps: true }
);

chatMessageSchema.index({ project: 1, createdAt: 1 });

// Prefer a dedicated AI database, but fall back to the shared auth/project
// database (or a single MONGODB_URI) so the service can boot on hosts where
// only one Mongo connection is configured. AI_MONGODB_URI is still the
// recommended setting for production isolation.
const mongoKey = process.env.AI_MONGODB_URI
    ? "AI_MONGODB_URI"
    : process.env.MONGODB_URI
      ? "MONGODB_URI"
      : "AUTH_MONGODB_URI";
const { connection } = getMongoConnection(mongoKey);
const ChatMessage =
    connection.models.ChatMessage || connection.model("ChatMessage", chatMessageSchema);

export default ChatMessage;
