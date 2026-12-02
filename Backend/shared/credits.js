import { redis } from "../gateway/shared/redis/redis.js";

export const SESSION_EXPIRY = 7 * 24 * 60 * 60;
export const DEFAULT_CREDITS = Number(process.env.DEFAULT_CREDITS || 200);
export const AI_CREDIT_COST = Number(process.env.AI_CREDIT_COST || 1);

const loadUserModel = async () => {
    const module = await import("../services/auth/models/user.model.js");
    return module.default;
};

const parseSession = (value) => (typeof value === "string" ? JSON.parse(value) : value);

const writeSession = async (key, data) => {
    await redis.set(key, JSON.stringify(data));
    await redis.expire(key, SESSION_EXPIRY);
};

export const getSessionUser = async (req) => {
    const sessionId = req.cookies?.sessionId;
    if (!sessionId) return null;

    const result = await redis.get(`session-${sessionId}`);
    return result ? parseSession(result) : null;
};

export const creditsOf = (user) => {
    const value = Number(user?.credits);
    return Number.isFinite(value) ? value : 0;
};

export const deductCredits = async (userId, amount) => {
    if (!userId || !Number.isFinite(amount) || amount <= 0) {
        throw new Error("A valid user and credit amount are required");
    }

    const User = await loadUserModel();
    const user = await User.findOneAndUpdate(
        { _id: userId, credits: { $gte: amount } },
        { $inc: { credits: -amount } },
        { new: true }
    );

    return user;
};

export const addCredits = async (userId, amount, plan) => {
    if (!userId || !Number.isFinite(amount) || amount <= 0) {
        throw new Error("A valid user and credit amount are required");
    }

    const User = await loadUserModel();
    const update = { $inc: { credits: amount } };
    if (plan) update.$set = { plan };

    return User.findByIdAndUpdate(userId, update, { new: true });
};

export const creditSnapshot = (user) => ({
    _id: user?._id,
    name: user?.name,
    email: user?.email,
    avatar: user?.avatar,
    credits: creditsOf(user),
    plan: user?.plan || "free",
});

/**
 * Keeps the Redis session (used by /api/me and protect) in sync with the
 * credits stored on the user document, so the navbar updates without a reload.
 */
export const syncSessionCredits = async (req, user) => {
    const sessionId = req.cookies?.sessionId;
    if (!sessionId || !user) return;

    const key = `session-${sessionId}`;
    const existing = await redis.get(key);
    if (!existing) return;

    const session = parseSession(existing);
    await writeSession(key, {
        ...session,
        credits: creditsOf(user),
        plan: user?.plan || session.plan || "free",
    });
};
