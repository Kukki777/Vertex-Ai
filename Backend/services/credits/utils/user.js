export const findUser = async (userId) => {
    if (!userId) return null;

    const module = await import("../../auth/models/user.model.js");
    const User = module.default;

    return User.findById(userId);
};
