import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft, Check, Loader2, Zap } from "lucide-react";
import { useDispatch, useSelector } from "react-redux";
import { selectUserData, setUserData } from "../redux/userSlice";
import { createOrder, getPlans, verifyPayment } from "../features/payment";

const loadCheckoutScript = () =>
    new Promise((resolve, reject) => {
        if (window.Razorpay) {
            resolve();
            return;
        }

        const script = document.createElement("script");
        script.src = "https://checkout.razorpay.com/v1/checkout.js";
        script.onload = () => resolve();
        script.onerror = () => reject(new Error("Could not load the checkout"));
        document.body.appendChild(script);
    });

function Plans() {
    const [plans, setPlans] = useState([]);
    const [keyId, setKeyId] = useState("");
    const [paymentsEnabled, setPaymentsEnabled] = useState(false);
    const [demoMode, setDemoMode] = useState(false);
    const [loading, setLoading] = useState(true);
    const [busyPlan, setBusyPlan] = useState("");
    const [success, setSuccess] = useState("");
    const [error, setError] = useState("");

    const userData = useSelector(selectUserData);
    const dispatch = useDispatch();
    const navigate = useNavigate();

    useEffect(() => {
        (async () => {
            try {
                const data = await getPlans();
                setPlans(data.plans || []);
                setKeyId(data.keyId || "");
                setPaymentsEnabled(!!data.paymentsEnabled);
                setDemoMode(!!data.demoMode);
            } catch {
                setError("Could not load plans. Please try again later.");
            } finally {
                setLoading(false);
            }
        })();
    }, []);

    const buy = async (plan) => {
        if (!paymentsEnabled && !demoMode) {
            setError("Payments are not configured yet.");
            return;
        }

        setError("");
        setSuccess("");
        setBusyPlan(plan.id);

        try {
            const order = await createOrder(plan.id);

            if (order.demo) {
                const verified = await verifyPayment({
                    razorpay_order_id: order.order.id,
                    razorpay_payment_id: `pay_${order.order.id}`,
                    razorpay_signature: "demo",
                    plan: plan.id,
                });

                dispatch(setUserData({ success: true, data: verified.data }));
                setSuccess(verified.message || `${plan.name} plan activated (demo).`);
                setBusyPlan("");
                setTimeout(() => navigate("/"), 1200);
                return;
            }

            await loadCheckoutScript();

            new window.Razorpay({
                key: order.keyId || keyId,
                amount: order.order.amount,
                currency: order.order.currency,
                name: "Vertex AI",
                description: `${plan.name} plan`,
                order_id: order.order.id,
                prefill: {
                    name: userData?.data?.name || "",
                    email: userData?.data?.email || "",
                },
                theme: { color: "#0ea5e9" },
                handler: async (response) => {
                    try {
                        const verified = await verifyPayment({
                            ...response,
                            plan: plan.id,
                        });

                        dispatch(setUserData({ success: true, data: verified.data }));
                        setSuccess(`${plan.name} plan activated. Happy building!`);
                        setTimeout(() => navigate("/"), 1200);
                    } catch (verificationError) {
                        setError(
                            verificationError?.response?.data?.message ||
                                "Payment verification failed."
                        );
                    } finally {
                        setBusyPlan("");
                    }
                },
                modal: { ondismiss: () => setBusyPlan("") },
            }).open();
        } catch (orderError) {
            setError(
                orderError?.response?.data?.message ||
                    orderError.message ||
                    "Could not start the payment."
            );
            setBusyPlan("");
        }
    };

    return (
        <div className="min-h-screen bg-slate-50 px-4 py-10 text-slate-900 dark:bg-[#07070c] dark:text-white">
            <div className="mx-auto w-full max-w-4xl">
                <Link
                    to="/"
                    className="mb-8 inline-flex items-center gap-2 text-sm text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
                >
                    <ArrowLeft size={15} />
                    Back to projects
                </Link>

                <div className="mb-10 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                    <div>
                        <h1 className="text-3xl font-bold tracking-tight">Plans</h1>
                        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                            Buy credits to keep building with the AI agent.
                        </p>
                    </div>

                    <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm shadow-sm dark:border-white/[0.08] dark:bg-white/[0.04]">
                        <Zap size={15} className="text-amber-400" fill="currentColor" />
                        <span className="font-semibold">{userData?.data?.credits ?? 0}</span>
                        <span className="text-slate-500 dark:text-slate-400">credits</span>
                    </div>
                </div>

                {loading ? (
                    <div className="flex justify-center py-20">
                        <Loader2 className="animate-spin text-slate-400" />
                    </div>
                ) : (
                    <div className="grid gap-5 sm:grid-cols-2">
                        {plans.map((plan) => (
                            <div
                                key={plan.id}
                                className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-white/[0.08] dark:bg-white/[0.03]"
                            >
                                <div className="mb-1 flex items-baseline justify-between">
                                    <h2 className="text-lg font-semibold">{plan.name}</h2>
                                    <p className="text-2xl font-bold">
                                        ₹{plan.price / 100}
                                        <span className="ml-1 text-xs font-normal text-slate-500">
                                            one time
                                        </span>
                                    </p>
                                </div>

                                <p className="mb-5 text-sm text-slate-500 dark:text-slate-400">
                                    {plan.credits.toLocaleString()} credits added to your account
                                </p>

                                <ul className="mb-6 space-y-2">
                                    {plan.features.map((feature) => (
                                        <li
                                            key={feature}
                                            className="flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300"
                                        >
                                            <Check size={14} className="text-emerald-500" />
                                            {feature}
                                        </li>
                                    ))}
                                </ul>

                                <button
                                    onClick={() => buy(plan)}
                                    disabled={busyPlan === plan.id || (!paymentsEnabled && !demoMode)}
                                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-white dark:text-slate-900"
                                >
                                    {busyPlan === plan.id ? (
                                        <>
                                            <Loader2 size={14} className="animate-spin" />
                                            Opening checkout…
                                        </>
                                    ) : (
                                        "Buy plan"
                                    )}
                                </button>
                            </div>
                        ))}
                    </div>
                )}

                {demoMode && !loading && (
                    <p className="mt-6 rounded-lg bg-amber-500/10 px-4 py-3 text-xs leading-relaxed text-amber-700 dark:text-amber-400">
                        Demo mode: checkout is simulated and no money is charged. Add RAZORPAY_KEY_ID
                        and RAZORPAY_KEY_SECRET to take real payments.
                    </p>
                )}

                {!paymentsEnabled && !demoMode && !loading && (
                    <p className="mt-6 text-xs text-slate-500 dark:text-slate-500">
                        Add RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET to enable checkout.
                    </p>
                )}

                {success && (
                    <p className="mt-6 rounded-lg bg-emerald-500/10 px-4 py-3 text-sm text-emerald-600 dark:text-emerald-400">
                        {success}
                    </p>
                )}

                {error && (
                    <p className="mt-6 rounded-lg bg-red-500/10 px-4 py-3 text-sm text-red-600 dark:text-red-400">
                        {error}
                    </p>
                )}
            </div>
        </div>
    );
}

export default Plans;
