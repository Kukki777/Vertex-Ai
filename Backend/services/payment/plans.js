export const PLANS = [
    {
        id: "starter",
        name: "Starter",
        price: 19900,
        credits: 200,
        features: [
            "200 AI credits",
            "Unlimited projects",
            "Community support",
        ],
    },
    {
        id: "pro",
        name: "Pro",
        price: 49900,
        credits: 600,
        features: [
            "600 AI credits",
            "Priority AI models",
            "Email support",
        ],
    },
    {
        id: "ultimate",
        name: "Ultimate",
        price: 99900,
        credits: 1500,
        features: [
            "1,500 AI credits",
            "Highest rate limits",
            "Priority support",
        ],
    },
];

export const findPlan = (id) => PLANS.find((plan) => plan.id === id) || null;
