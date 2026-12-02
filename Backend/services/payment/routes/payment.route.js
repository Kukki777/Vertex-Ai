import express from "express";
import {
    createOrder,
    getPlans,
    verifyPayment,
} from "../controllers/payment.controller.js";

const router = express.Router();

router.get("/plans", getPlans);
router.post("/create-order", createOrder);
router.post("/verify", verifyPayment);

export default router;
