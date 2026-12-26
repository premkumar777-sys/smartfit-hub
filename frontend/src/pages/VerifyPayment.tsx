import { useState, useEffect } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Container } from "@/components/Container";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { 
    Check, 
    ArrowLeft, 
    ShieldCheck, 
    Lock, 
    Sparkles, 
    Loader2, 
    Zap, 
    Play, 
    ExternalLink,
    Globe,
    RefreshCw
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/use-auth";
import { ADMIN_TEST_PLAN, PRO_PLANS } from "@/config/payments";
import { usePlanOffers } from "@/hooks/usePlanOffers";
import { checkIsAdmin } from "@/lib/admin";
import { PRO_FEATURES } from "@/config/planFeatures";
import { isAndroidNativeApp } from "@/lib/platform";
import { toFunctionError } from "@/lib/functionError";

const PAID_PLANS = PRO_PLANS.filter((plan) => plan.id !== "trial");

export default function VerifyPayment() {
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const { user, isAuthenticated, isLoading: authLoading } = useAuth();
    
    const planParam = searchParams.get("plan");
    const initialPlan = PRO_PLANS.find(p => p.id === planParam) || PRO_PLANS[0];
    
    const { withOffer } = usePlanOffers();
    const [chosenPlan, setSelectedPlan] = useState(initialPlan);
    const selectedPlan = withOffer(chosenPlan);
    const [isAdmin, setIsAdmin] = useState(false);
    const [isActivatingTrial, setIsActivatingTrial] = useState(false);
    const [isOpeningCheckout, setIsOpeningCheckout] = useState(false);
    const [hasActiveSub, setHasActiveSub] = useState(false);
    const [canStartTrial, setCanStartTrial] = useState(true);
    const [isOnTrial, setIsOnTrial] = useState(false);
    const [checkingSub, setCheckingSub] = useState(true);
    const isAndroidApp = isAndroidNativeApp();

    // Check if the user already has a subscription
    const checkExistingSubscription = async () => {
        if (!user) {
            setCheckingSub(false);
            return false;
        }

        try {
            const { data, error } = await supabase
                .from("subscriptions")
                .select("plan_id, status, current_period_end")
                .eq("user_id", user.id)
                .order("current_period_end", { ascending: false, nullsFirst: false });

            if (error) throw error;

            const current = data.find(
                (sub) => sub.status === "active" && new Date(sub.current_period_end) > new Date()
            );
            const onTrial = current?.plan_id === "trial";
            const paid = Boolean(current) && !onTrial;

            // The trial is only for accounts that never had a plan. Trial users can still buy one.
            const trialUsed = data.length > 0;
            setCanStartTrial(!trialUsed);
            setIsOnTrial(onTrial);
            if (trialUsed) {
                setSelectedPlan((plan) => (plan.id === "trial" ? PAID_PLANS[0] : plan));
            }
            setHasActiveSub(paid);
            return paid;
        } catch (err) {
            console.error("Subscription validation error:", err);
            return false;
        } finally {
            setCheckingSub(false);
        }
    };

    useEffect(() => {
        checkExistingSubscription();
        if (user) checkIsAdmin().then(setIsAdmin);
    }, [user]);

    const handleRecheckAccess = async () => {
        setCheckingSub(true);
        const isActive = await checkExistingSubscription();
        if (isActive) {
            toast.success("🎉 Active subscription detected! Pro access unlocked.");
        } else {
            toast.info("No active web subscription found yet. If you recently paid, please wait a minute for sync.");
        }
    };

    // Handle Trial Activation
    const handleActivateTrial = async () => {
        if (!user) {
            toast.error("Please sign in to start your trial.");
            return;
        }

        setIsActivatingTrial(true);

        try {
            const { error } = await supabase.rpc("activate_trial");
            if (error) throw error;

            toast.success("🎉 Your 7-Day Free Trial is now active!");
            navigate("/dashboard");
        } catch (err: any) {
            console.error("Trial error:", err);
            toast.error(err.message || "An error occurred during trial activation.");
        } finally {
            setIsActivatingTrial(false);
        }
    };

    const handleCheckout = async () => {
        setIsOpeningCheckout(true);
        try {
            const { data, error } = await supabase.functions.invoke("instamojo-checkout", {
                body: {
                    action: "create",
                    plan: selectedPlan.id,
                    shownPrice: Number(selectedPlan.price.replace(/\D/g, "")),
                },
            });
            if (error) throw await toFunctionError(error, "Checkout could not be opened. Please try again.");
            window.location.href = data.url;
        } catch (err: any) {
            console.error("Checkout error:", err);
            toast.error(err.message);
            setIsOpeningCheckout(false);
        }
    };

    const handleUpgradeClick = () => {
        if (selectedPlan.id === "trial") {
            handleActivateTrial();
        } else {
            void handleCheckout();
        }
    };

    if (authLoading || checkingSub) {
        return (
            <div className="min-h-screen bg-[#050505] flex items-center justify-center text-white">
                <Loader2 className="w-8 h-8 animate-spin text-[#00FF9C]" />
            </div>
        );
    }

    if (!isAuthenticated) {
        return (
            <div className="min-h-screen bg-[#050505] flex items-center justify-center text-white px-4">
                <Card className="max-w-md w-full border border-zinc-800 bg-[#0c0d10] shadow-2xl rounded-2xl p-6 md:p-8 text-center space-y-6">
                    <div className="w-12 h-12 rounded-full bg-zinc-900 border border-zinc-800 flex items-center justify-center mx-auto">
                        <Lock className="w-5 h-5 text-[#00FF9C]" />
                    </div>
                    <div className="space-y-2">
                        <h2 className="text-2xl font-bold font-outfit">Upgrade Required</h2>
                        <p className="text-sm text-zinc-400">
                            Please sign in or create an account to start your 7-day free trial or upgrade to a premium plan.
                        </p>
                    </div>
                    <Button
                        onClick={() => navigate("/auth", { state: { returnUrl: "/upgrade" } })}
                        className="w-full h-11 bg-[#00FF9C] hover:bg-[#00e08b] text-black font-bold rounded-lg transition-colors"
                    >
                        Sign In / Register
                    </Button>
                    <Button
                        variant="ghost"
                        onClick={() => navigate(-1)}
                        className="w-full text-xs text-zinc-500 hover:text-white"
                    >
                        Go Back
                    </Button>
                </Card>
            </div>
        );
    }

    return (
        <div className="min-h-screen bg-[#050505] text-white pb-20" style={{ paddingTop: 'calc(var(--header-height) + 1.5rem)' }}>
            <Container className="max-w-6xl">
                {/* Back Link */}
                <Button
                    variant="ghost"
                    size="sm"
                    className="mb-8 text-zinc-400 hover:text-white -ml-2"
                    onClick={() => navigate(-1)}
                >
                    <ArrowLeft className="w-4 h-4 mr-2" />
                    Back
                </Button>

                {hasActiveSub ? (
                    <Card className="border border-zinc-800 bg-[#0c0d10] p-8 text-center max-w-xl mx-auto space-y-6 rounded-2xl shadow-xl">
                        <div className="w-16 h-16 rounded-full bg-[#00FF9C]/10 border border-[#00FF9C]/25 flex items-center justify-center mx-auto text-[#00FF9C]">
                            <ShieldCheck className="w-8 h-8" />
                        </div>
                        <div className="space-y-2">
                            <h2 className="text-3xl font-bold font-outfit">Pro Status Active</h2>
                            <p className="text-zinc-400 text-sm">
                                You already have an active premium subscription. All features are fully unlocked for you!
                            </p>
                        </div>
                        <Button
                            onClick={() => navigate("/dashboard")}
                            className="w-full h-12 bg-[#00FF9C] hover:bg-[#00e08b] text-black font-bold rounded-lg transition-colors"
                        >
                            Go to Dashboard
                        </Button>
                    </Card>
                ) : (
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-start">
                        {/* Left Side: Product Details & Features */}
                        <div className="lg:col-span-6 space-y-8">
                            <div className="space-y-3">
                                <Badge className="bg-[#00FF9C]/10 text-[#00FF9C] hover:bg-[#00FF9C]/20 border-none px-3 py-1 font-semibold text-xs rounded-md">
                                    SMARTFIT PRO
                                </Badge>
                                <h1 className="text-4xl md:text-5xl font-bold font-outfit leading-tight">
                                    Unlock Your Full <br />Fitness Potential
                                </h1>
                                <p className="text-zinc-400 text-base leading-relaxed max-w-md">
                                    {isOnTrial
                                        ? "Your free trial is active. Choose a plan now and its days are added after your trial ends."
                                        : "Go Pro for the AI pose camera and higher limits on every AI feature."}
                                </p>
                            </div>

                            {/* Features list */}
                            <div className="space-y-4">
                                {PRO_FEATURES.map((item, index) => (
                                    <div key={index} className="flex gap-3">
                                        <div className="mt-1 flex-shrink-0 w-5 h-5 rounded bg-zinc-900 border border-zinc-800 flex items-center justify-center text-[#00FF9C]">
                                            <Check className="w-3.5 h-3.5" />
                                        </div>
                                        <div>
                                            <h4 className="text-sm font-bold text-white">{item}</h4>
                                        </div>
                                    </div>
                                ))}
                            </div>

                            {/* Trust Footer */}
                            <div className="pt-6 border-t border-zinc-800 flex items-center gap-6 text-xs text-zinc-500">
                                <div className="flex items-center gap-1.5">
                                    <ShieldCheck className="w-4 h-4 text-zinc-400" />
                                    Secure Verification
                                </div>
                                <div>•</div>
                                <div>Cancel anytime</div>
                                <div>•</div>
                                <div>Instant Activation</div>
                            </div>
                        </div>

                        {/* Right Side: Plans Selection & Action Button */}
                        <div className="lg:col-span-6">
                            <Card className="border border-zinc-800 bg-[#0c0d10] p-6 md:p-8 rounded-2xl shadow-xl space-y-8">
                                <div className="space-y-1">
                                    <h3 className="text-xl font-bold font-outfit">Select Subscription</h3>
                                    <p className="text-xs text-zinc-400">Choose the option that matches your goal.</p>
                                </div>

                                {/* Plan selector cards */}
                                <div className="space-y-4">
                                    {[...(canStartTrial ? PRO_PLANS : PAID_PLANS), ...(isAdmin ? [ADMIN_TEST_PLAN] : [])].map(withOffer).map((plan) => {
                                        const isSelected = selectedPlan.id === plan.id;
                                        return (
                                            <div
                                                key={plan.id}
                                                onClick={() => setSelectedPlan(plan)}
                                                className={`cursor-pointer rounded-xl p-4 border transition-all flex items-center justify-between relative ${
                                                    isSelected
                                                        ? "border-[#00FF9C] bg-[#111319]"
                                                        : "border-zinc-800 hover:border-zinc-700 bg-zinc-950/40"
                                                }`}
                                            >
                                                <div className="flex items-center gap-3">
                                                    <div className={`w-4 h-4 rounded-full border flex items-center justify-center ${
                                                        isSelected ? "border-[#00FF9C]" : "border-zinc-600"
                                                    }`}>
                                                        {isSelected && <div className="w-2 h-2 rounded-full bg-[#00FF9C]" />}
                                                    </div>
                                                    <div>
                                                        <div className="flex items-center gap-2">
                                                            <span className="text-sm font-bold text-white">{plan.name}</span>
                                                            {plan.badge && (
                                                                <Badge className="bg-[#00FF9C] text-black hover:bg-[#00FF9C] text-[9px] px-1.5 py-0 rounded font-semibold uppercase">
                                                                    {plan.badge}
                                                                </Badge>
                                                            )}
                                                        </div>
                                                        <span className="text-xs text-zinc-400">{plan.period}</span>
                                                        {plan.offerEnds && (
                                                            <span className="block text-xs font-semibold text-[#00FF9C]">{plan.offerEnds}</span>
                                                        )}
                                                    </div>
                                                </div>
                                                <div className="text-right flex flex-col items-end">
                                                    <span className="text-lg font-black text-white">{plan.price}</span>
                                                    {plan.originalPrice && (
                                                        <span className="text-xs text-zinc-500 line-through font-normal">{plan.originalPrice}</span>
                                                    )}
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>

                                {/* Summary details */}
                                <div className="p-4 rounded-xl bg-zinc-950/50 border border-zinc-900 space-y-3">
                                    <div className="flex justify-between text-xs text-zinc-400">
                                        <span>Plan selected</span>
                                        <span className="text-white font-semibold">{selectedPlan.name}</span>
                                    </div>
                                    <div className="flex justify-between text-xs text-zinc-400">
                                        <span>Duration</span>
                                        <span className="text-white font-semibold">
                                            {selectedPlan.period}
                                        </span>
                                    </div>
                                    <div className="h-px bg-zinc-800 my-1" />
                                    <div className="flex justify-between text-sm">
                                        <span className="font-bold text-zinc-300">Total Payable</span>
                                        <span className="font-black text-[#00FF9C] text-base">{selectedPlan.price}</span>
                                    </div>
                                </div>

                                {!isAndroidApp && selectedPlan.id !== "trial" && (
                                    <p className="text-xs text-zinc-400 leading-relaxed">
                                        Pro will be added to <span className="font-bold text-white break-all">{user?.email}</span>.
                                    </p>
                                )}

                                {/* Checkout / Compliance Action Area */}
                                {isAndroidApp && selectedPlan.id !== "trial" ? (
                                    <div className="space-y-3 pt-2">
                                        <div className="p-4 rounded-xl bg-emerald-950/30 border border-emerald-500/25 space-y-2 text-left">
                                            <div className="flex items-center gap-2 text-emerald-400 font-semibold text-xs">
                                                <Globe className="w-4 h-4 shrink-0" />
                                                <span>Web-Managed Subscription</span>
                                            </div>
                                            <p className="text-xs text-zinc-300 leading-relaxed">
                                                In accordance with app store policy, paid subscriptions are managed via our web portal. Please visit <span className="font-bold text-white">smartfitai.in</span> in any browser to choose a paid plan.
                                            </p>
                                            <p className="text-[11px] text-zinc-400">
                                                Already subscribed on web? Tap below to sync your Pro access instantly.
                                            </p>
                                        </div>

                                        <Button
                                            type="button"
                                            onClick={handleRecheckAccess}
                                            disabled={checkingSub}
                                            variant="outline"
                                            className="w-full h-11 border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/10 font-bold text-xs uppercase tracking-wider rounded-lg transition-colors flex items-center justify-center gap-2 cursor-pointer"
                                        >
                                            <RefreshCw className={`w-3.5 h-3.5 ${checkingSub ? "animate-spin" : ""}`} />
                                            {checkingSub ? "Verifying..." : "Check Active Access"}
                                        </Button>

                                        {canStartTrial && (
                                        <Button
                                            type="button"
                                            onClick={() => {
                                                const trialPlan = PRO_PLANS.find(p => p.id === "trial") || PRO_PLANS[0];
                                                setSelectedPlan(trialPlan);
                                            }}
                                            className="w-full h-11 bg-zinc-800 hover:bg-zinc-700 text-white font-bold text-xs uppercase tracking-wider rounded-lg transition-colors flex items-center justify-center gap-2 cursor-pointer"
                                        >
                                            <Play className="w-3.5 h-3.5 fill-current text-[#00FF9C]" />
                                            Switch to 7-Day Free Trial
                                        </Button>
                                        )}
                                    </div>
                                ) : (
                                    <Button
                                        onClick={handleUpgradeClick}
                                        disabled={isActivatingTrial || isOpeningCheckout}
                                        className="w-full h-12 bg-[#00FF9C] hover:bg-[#00e08b] text-black font-black text-sm uppercase tracking-wider rounded-lg transition-colors flex items-center justify-center gap-2 cursor-pointer"
                                    >
                                        {isActivatingTrial ? (
                                            <>
                                                <Loader2 className="w-4 h-4 animate-spin text-black" />
                                                Activating Trial...
                                            </>
                                        ) : selectedPlan.id === "trial" ? (
                                            <>
                                                <Play className="w-4 h-4 text-black fill-current" />
                                                Start 7-Day Free Trial
                                            </>
                                        ) : isOpeningCheckout ? (
                                            <>
                                                <Loader2 className="w-4 h-4 animate-spin text-black" />
                                                Opening Checkout...
                                            </>
                                        ) : (
                                            <>
                                                Proceed to Checkout
                                                <ExternalLink className="w-4 h-4 text-black" />
                                            </>
                                        )}
                                    </Button>
                                )}
                            </Card>
                        </div>
                    </div>
                )}
            </Container>
        </div>
    );
}
