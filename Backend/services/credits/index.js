import express from "express";
import dotenv from "dotenv";
dotenv.config();

import cookieParser from "cookie-parser";
import { connectMongo } from "../../shared/mongo.js";
import creditsRouter from "./routes/credits.route.js";

const app = express();
const PORT = Number(process.env.PORT) || 3006;

app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());

app.get("/health", (_req, res) => res.status(200).json({ status: "ok" }));
app.use("/", creditsRouter);
app.get("/", (_req, res) => {
    res.send("Hello from credits service");
});

const start = async () => {
    try {
        await connectMongo("AUTH_MONGODB_URI");
        console.log("Connected to MongoDB");
    } catch (error) {
        console.error("MongoDB connection failed:", error.message);
    }

    app.listen(PORT, () => {
        console.log(`Server listening on port ${PORT}`);
    });
};

start();
