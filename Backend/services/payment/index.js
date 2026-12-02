import express from "express";
import dotenv from "dotenv";
dotenv.config();

import cookieParser from "cookie-parser";
import { protect } from "../../gateway/middleware/protect.js";
import { connectMongo } from "../../shared/mongo.js";
import paymentRouter from "./routes/payment.route.js";

const app = express();
const PORT = Number(process.env.PORT) || 3007;

app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());

const attachUserId = (req, _res, next) => {
    req.headers["x-user-id"] = req.user?._id;
    next();
};

app.get("/health", (_req, res) => res.status(200).json({ status: "ok" }));
app.use("/", protect, attachUserId, paymentRouter);
app.get("/", (_req, res) => {
    res.send("Hello from payment service");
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
