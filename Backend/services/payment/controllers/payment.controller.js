import crypto from "crypto";
import PaymentOrder from "../models/paymentOrder.model.js";
import { PLANS, findPlan } from "../plans.js";
import { addCredits, creditSnapshot, syncSessionCredits } from "../../../shared/credits.js";
import { findPurchaseUser } from "./user.js";

const keyId = () => process.env.RAZORPAY_KEY_ID || "";
const keySecret = () => process.env.RAZORPAY_KEY_SECRET || "";

export const paymentsEnabled = () => Boolean(keyId() && keySecret());

export const demoMode = () =>
    process.env.PAYMENTS_DEMO === "true" ||
    (!paymentsEnabled() && process.env.NODE_ENV !== "production");

const userIdOf = (req) => req.headers["x-user-id"] || req.user?._id;

const createRazorpayOrder = async ({ amount, receipt, notes }) => {
    const auth = Buffer.from(`${keyId()}:${keySecret()}`).toString("base64");

    const response = await fetch("https://api.razorpay.com/v1/orders", {
        method: "POST",
        headers: {
            Authorization: `Basic ${auth}`,
            "Content-Type": "application/json",
        },
        body: JSON.stringify({
            amount,
            currency: "INR",
            receipt,
            notes,
        }),
    });

    const data = await response.json();

    if (!response.ok) {
        throw new Error(
            data?.error?.description || "Razorpay rejected the order request"
        );
    }

    return data;
};

export const getPlans = async (_req, res) => {
    return res.status(200).json({
        success: true,
        plans: PLANS,
        keyId: keyId(),
        paymentsEnabled: paymentsEnabled(),
        demoMode: demoMode(),
    });
};

export const createOrder = async (req, res) => {
    try {
        const userId = userIdOf(req);
        const plan = findPlan(req.body?.plan);

        if (!userId) {
            return res.status(401).json({ success: false, message: "Unauthorized" });
        }

        if (!plan) {
            return res.status(400).json({
                success: false,
                message: "Unknown plan",
            });
        }

        const receipt = `rcpt_${Date.now()}_${String(userId).slice(-6)}`;
        const demo = demoMode();

        if (!demo && !paymentsEnabled()) {
            return res.status(503).json({
                success: false,
                message:
                    "Payments are not configured. Add RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET.",
            });
        }

        const order = demo
            ? {
                  id: `order_demo_${crypto.randomBytes(8).toString("hex")}`,
                  amount: plan.price,
                  currency: "INR",
                  receipt,
                  status: "created",
              }
            : await createRazorpayOrder({
                  amount: plan.price,
                  receipt,
                  notes: { planId: plan.id, userId: String(userId) },
              });

        await PaymentOrder.create({
            user: userId,
            planId: plan.id,
            credits: plan.credits,
            amount: plan.price,
            currency: order.currency || "INR",
            orderId: order.id,
            demo,
        });

        return res.status(200).json({
            success: true,
            demo,
            keyId: keyId(),
            order: {
                id: order.id,
                amount: order.amount,
                currency: order.currency || "INR",
                receipt,
            },
        });
    } catch (error) {
        console.error("CREATE ORDER ERROR:", error);
        return res.status(500).json({
            success: false,
            message: error.message || "Could not start the payment.",
        });
    }
};

const validSignature = ({ orderId, paymentId, signature }) => {
    const expected = crypto
        .createHmac("sha256", keySecret())
        .update(`${orderId}|${paymentId}`)
        .digest("hex");

    const received = String(signature || "");

    if (received.length !== expected.length) return false;

    return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(received));
};

export const verifyPayment = async (req, res) => {
    try {
        const userId = userIdOf(req);
        const {
            razorpay_order_id: orderId,
            razorpay_payment_id: paymentId,
            razorpay_signature: signature,
            plan: planId,
        } = req.body || {};

        if (!userId) {
            return res.status(401).json({ success: false, message: "Unauthorized" });
        }

        if (!orderId) {
            return res.status(400).json({
                success: false,
                message: "razorpay_order_id is required",
            });
        }

        const order = await PaymentOrder.findOne({ orderId, user: userId });

        if (!order) {
            return res.status(404).json({
                success: false,
                message: "Order not found",
            });
        }

        if (planId && planId !== order.planId) {
            return res.status(400).json({
                success: false,
                message: "Order does not match the selected plan",
            });
        }

        if (order.status === "paid") {
            const user = await findPurchaseUser(userId);
            return res.status(200).json({
                success: true,
                message: "This payment was already applied.",
                data: creditSnapshot(user),
            });
        }

        if (!order.demo && !validSignature({ orderId, paymentId, signature })) {
            await PaymentOrder.updateOne({ _id: order._id }, { status: "failed" });
            return res.status(400).json({
                success: false,
                message: "Payment verification failed: invalid signature.",
            });
        }

        const plan = findPlan(order.planId);
        const user = await addCredits(order.user, order.credits, plan?.name || "pro");

        await PaymentOrder.updateOne(
            { _id: order._id },
            {
                status: "paid",
                paymentId: paymentId || `pay_${orderId}`,
                signature: signature || "demo",
            }
        );

        await syncSessionCredits(req, user);

        return res.status(200).json({
            success: true,
            message: order.demo
                ? `${plan?.name || "Your"} plan activated (demo).`
                : `${plan?.name || "Your"} plan activated. Happy building!`,
            data: creditSnapshot(user),
        });
    } catch (error) {
        console.error("VERIFY PAYMENT ERROR:", error);
        return res.status(500).json({
            success: false,
            message: "Payment verification failed.",
        });
    }
};
