import express from "express";
import { add, deduct, getCredits } from "../controllers/credits.controller.js";

const router = express.Router();

router.get("/", getCredits);
router.post("/add", add);
router.post("/deduct", deduct);

export default router;
