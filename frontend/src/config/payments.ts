import { isAndroidNativeApp } from "@/lib/platform";

/**
 * Payment Configuration for SmartFit AI Hub
 * 
 * Update the payment links here once you have your Razorpay links.
 * All components will automatically use these links.
 */

export const WHATSAPP_NUMBER = "917671862872"; // Replace with your business number (e.g., 919876543210)

export interface PaymentPlan {
    id: string;
    name: string;
    price: string;
    originalPrice?: string;
    period: string;
    link: string;
    badge?: string;
    offerEnds?: string;
}

// ===========================================
// PRO PLANS (For individual users)
// Prices and durations must match PAID_PLANS in supabase/functions/_shared/instamojo.ts
// ===========================================
export const PRO_PLANS: PaymentPlan[] = [
    {
        id: "trial",
        name: "7-Day Trial",
        price: "₹0",
        period: "7 days",
        link: "#",
        badge: "Free Trial"
    },
    {
        id: "monthly_31",
        name: "31 Days Plan",
        price: "₹699",
        originalPrice: "₹899",
        period: "31 days",
        link: "https://imjo.in/KHh48R",
        badge: "Save 22%"
    },
    {
        id: "quarterly_90",
        name: "90 Days Plan",
        price: "₹1279",
        originalPrice: "₹2097",
        period: "90 days",
        link: "https://imjo.in/DHbKMq",
        badge: "39% Off"
    }
];

// A real ₹10 payment to check that everything works. Only admins see it, and the
// server refuses it for everyone else.
export const ADMIN_TEST_PLAN: PaymentPlan = {
    id: "admin_test",
    name: "Payment Test",
    price: "₹10",
    period: "1 day",
    link: "#",
    badge: "Admins only"
};

// ===========================================
// BUSINESS PLANS (For gym owners/trainers)
// ===========================================
export const BUSINESS_PLANS: PaymentPlan[] = [
    {
        id: "biz_monthly",
        name: "Monthly",
        price: "₹999",
        period: "per month",
        link: "RAZORPAY_BIZ_MONTHLY_LINK", // TODO: Replace with Razorpay link
        badge: "Popular"
    },
    {
        id: "biz_yearly",
        name: "Yearly",
        price: "₹9,999",
        period: "per year",
        link: "RAZORPAY_BIZ_YEARLY_LINK", // TODO: Replace with Razorpay link
        badge: "Save 20%"
    }
];

// ===========================================
// COACHING PLAN
// ===========================================
export const COACHING_PLAN: PaymentPlan = {
    id: "coaching",
    name: "Personal Coaching",
    price: "₹9",
    period: "per month",
    link: "https://imjo.in/vJwgza" // ₹9/month coaching link
};

// ===========================================
// BODY TRANSFORMATION PLAN
// ===========================================
export const BODY_TRANSFORMATION_PLAN: PaymentPlan = {
    id: "body_transformation",
    name: "Body Transformation",
    price: "499",
    period: "40 days",
    link: "https://imjo.in/QPuCvc", // ₹499 / 40-day body transformation link
    badge: "Most Popular"
};

// ===========================================
// HELPER FUNCTIONS
// ===========================================

/**
 * Get the default Pro plans
 */
export function getProPlans(): PaymentPlan[] {
    return PRO_PLANS;
}

/**
 * Get the default Business plans
 */
export function getBusinessPlans(): PaymentPlan[] {
    return BUSINESS_PLANS;
}

/**
 * Open a payment link in a new tab (Web only).
 * On Android TWA/App, intercepts to maintain strict compliance with Google Play Policy Section 15.
 */
export function openPaymentLink(link: string): void {
    if (isAndroidNativeApp()) {
        console.warn("External checkout blocked inside Android native/TWA app for Google Play compliance.");
        alert("Subscriptions are managed via our web portal at https://www.smartfitai.in. Please visit our website in your browser to manage your subscription, then sign in here.");
        return;
    }

    if (link.startsWith("RAZORPAY_")) {
        console.warn("Payment link not configured yet:", link);
        alert("Payment links are being set up. Please try again later.");
        return;
    }
    window.open(link, "_blank");
}
