export const findPurchaseUser = async (userId) => {
    const module = await import("../../auth/models/user.model.js");
    const User = module.default;

    return User.findById(userId);
};
