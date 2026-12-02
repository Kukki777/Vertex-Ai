import {
    addCredits,
    creditSnapshot,
    deductCredits,
    syncSessionCredits,
} from "../../../shared/credits.js";

const requireInternalKey = (req, res) => {
    const expected = process.env.INTERNAL_API_KEY;

    if (!expected) {
        res.status(503).json({
            success: false,
            message: "INTERNAL_API_KEY is not configured",
        });
        return false;
    }

    if (req.headers["x-internal-key"] !== expected) {
        res.status(403).json({
            success: false,
            message: "This endpoint is reserved for internal services",
        });
        return false;
    }

    return true;
};

const amountOf = (body) => {
    const amount = Number(body?.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 100000) return null;
    return Math.floor(amount);
};

export const getCredits = async (req, res) => {
    try {
        if (!requireInternalKey(req, res)) return;

        const { findUser } = await import("../utils/user.js");
        const user = await findUser(req.query.userId || req.headers["x-user-id"]);

        if (!user) {
            return res.status(404).json({ success: false, message: "User not found" });
        }

        return res.status(200).json({ success: true, data: creditSnapshot(user) });
    } catch (error) {
        console.error("GET CREDITS ERROR:", error);
        return res.status(500).json({ success: false, message: "Could not read credits" });
    }
};

export const add = async (req, res) => {
    try {
        if (!requireInternalKey(req, res)) return;

        const userId = req.body?.userId || req.headers["x-user-id"];
        const amount = amountOf(req.body);

        if (!userId || !amount) {
            return res.status(400).json({
                success: false,
                message: "userId and a positive amount are required",
            });
        }

        const user = await addCredits(userId, amount, req.body?.plan);
        await syncSessionCredits(req, user);

        return res.status(200).json({ success: true, data: creditSnapshot(user) });
    } catch (error) {
        console.error("ADD CREDITS ERROR:", error);
        return res.status(500).json({ success: false, message: "Could not add credits" });
    }
};

export const deduct = async (req, res) => {
    try {
        if (!requireInternalKey(req, res)) return;

        const userId = req.body?.userId || req.headers["x-user-id"];
        const amount = amountOf(req.body);

        if (!userId || !amount) {
            return res.status(400).json({
                success: false,
                message: "userId and a positive amount are required",
            });
        }

        const user = await deductCredits(userId, amount);

        if (!user) {
            return res.status(402).json({
                success: false,
                message: "Not enough credits",
            });
        }

        await syncSessionCredits(req, user);

        return res.status(200).json({ success: true, data: creditSnapshot(user) });
    } catch (error) {
        console.error("DEDUCT CREDITS ERROR:", error);
        return res.status(500).json({ success: false, message: "Could not deduct credits" });
    }
};
