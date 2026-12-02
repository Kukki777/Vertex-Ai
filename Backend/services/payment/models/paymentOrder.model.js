import mongoose from "mongoose";
import { getMongoConnection } from "../../../shared/mongo.js";

const paymentOrderSchema = new mongoose.Schema(
    {
        user: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
            index: true,
        },
        planId: { type: String, required: true },
        credits: { type: Number, required: true },
        amount: { type: Number, required: true },
        currency: { type: String, default: "INR" },
        orderId: { type: String, required: true, unique: true },
        paymentId: { type: String, default: "" },
        signature: { type: String, default: "" },
        status: {
            type: String,
            enum: ["created", "paid", "failed"],
            default: "created",
        },
        demo: { type: Boolean, default: false },
    },
    { timestamps: true }
);

const { connection } = getMongoConnection("AUTH_MONGODB_URI");
const PaymentOrder =
    connection.models.PaymentOrder ||
    connection.model("PaymentOrder", paymentOrderSchema);

export default PaymentOrder;
