import express from "express";
import dotenv from "dotenv";
dotenv.config();

import cookieParser from "cookie-parser";
import { protect } from "../../gateway/middleware/protect.js";
import { connectMongo } from "../../shared/mongo.js";
import aiRouter from "./routes/ai.route.js";

const app = express();
const PORT = Number(process.env.PORT) || 3004;

app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());

const attachUserId = (req, _res, next) => {
    req.headers["x-user-id"] = req.user?._id;
    next();
};

app.get("/health", (_req, res) => res.status(200).json({ status: "ok" }));
app.use("/", protect, attachUserId, aiRouter);
app.get("/", (_req, res) => {
    res.send("Hello from ai service");
});

const start = async () => {
    try {
        // Open every database this service uses up front. Mongoose only buffers
        // operations for 10s, and a lazy first connection can take longer.
        await Promise.all([
            connectMongo("AI_MONGODB_URI"),
            connectMongo("AUTH_MONGODB_URI"),
            connectMongo("FILE_MONGODB_URI"),
            connectMongo("PROJECT_MONGODB_URI"),
        ]);
        console.log("Connected to MongoDB");
    } catch (error) {
        console.error("MongoDB connection failed:", error.message);
    }

    app.listen(PORT, () => {
        console.log(`Server listening on port ${PORT}`);
    });
};

start();
