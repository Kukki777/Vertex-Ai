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

const { connection } = getMongoConnection("AI_MONGODB_URI");
const ChatMessage =
    connection.models.ChatMessage || connection.model("ChatMessage", chatMessageSchema);

export default ChatMessage;
