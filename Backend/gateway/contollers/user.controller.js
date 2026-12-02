export const getcurrentUser = async (req, res) => {
    try {
        const user = req.user;
        if (!user) {
            return res.status(404).json({
                success: false,
                message: "User not found",
            });
        }

        let data = { ...user };

        try {
            const { default: User } = await import("../../services/auth/models/user.model.js");
            const document = await User.findById(user._id).select("name email avatar credits plan");

            if (document) {
                let credits = document.credits;

                if (typeof credits !== "number") {
                    credits = Number(process.env.DEFAULT_CREDITS || 200);
                    await User.updateOne({ _id: user._id }, { $set: { credits } });
                }

                data = {
                    ...data,
                    name: document.name || data.name,
                    email: document.email || data.email,
                    avatar: document.avatar ?? data.avatar,
                    credits,
                    plan: document.plan || data.plan || "free",
                };
            }
        } catch (error) {
            console.error("Could not refresh credits:", error.message);
        }

        if (typeof data.credits !== "number") {
            data.credits = 0;
        }

        return res.status(200).json({
            success: true,
            data,
        });
    } catch (error) {
        console.error("Error fetching current user:", error);
        return res.status(500).json({
            success: false,
            message: "Internal Server Error",
        });
    }
};
