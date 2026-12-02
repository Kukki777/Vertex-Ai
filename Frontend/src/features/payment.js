import { api } from "../utils/axios";

export const getPlans = async () => {
    const { data } = await api.get("/api/payment/plans");
    return data;
};

export const createOrder = async (plan) => {
    const { data } = await api.post("/api/payment/create-order", { plan });
    return data;
};

export const verifyPayment = async (payload) => {
    const { data } = await api.post("/api/payment/verify", payload);
    return data;
};
