import express from "express";
import { chat, clearHistory, getCredits, getHistory } from "../controllers/ai.controller.js";

const router = express.Router();

router.get("/history", getHistory);
router.delete("/history", clearHistory);
router.get("/credits", getCredits);
router.post("/chat", chat);

export default router;
