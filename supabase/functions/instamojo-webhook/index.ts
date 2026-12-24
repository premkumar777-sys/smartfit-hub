// Instamojo Webhook Handler
// Verifies Instamojo's signature, records the payment once, activates or extends
// the subscription, and sends the billing emails.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import {
    sendEmail,
    subscriptionConfirmationTemplate,
    paymentSuccessTemplate,
    paymentFailedTemplate
} from '../_shared/email.ts';
import { isValidInstamojoMac, planForAmount } from '../_shared/instamojo.ts';

function respond(body: Record<string, unknown>, status = 200) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' }
    });
}

Deno.serve(async (req) => {
    if (req.method !== 'POST') {
        return respond({ success: false, message: 'Method not allowed' }, 405);
    }

    try {
        const salt = Deno.env.get('INSTAMOJO_PRIVATE_SALT');
        if (!salt) {
            console.error('INSTAMOJO_PRIVATE_SALT is not set; refusing to process payments');
            return respond({ success: false, message: 'Webhook not configured' }, 500);
        }

        // Instamojo sends data as form-urlencoded
        const fields: Record<string, string> = {};
        for (const [name, value] of (await req.formData()).entries()) {
            fields[name] = String(value);
        }

        if (!(await isValidInstamojoMac(fields, salt))) {
            console.warn('Rejected Instamojo webhook with an invalid signature');
            return respond({ success: false, message: 'Invalid signature' }, 401);
        }

        const paymentId = fields.payment_id;
        const status = fields.status;
        const buyerEmail = (fields.buyer || fields.buyer_email || '').trim();
        const amount = Number(fields.amount);
        const purpose = fields.purpose || null;
        const siteUrl = Deno.env.get('NEXT_PUBLIC_SITE_URL') || 'https://smartfitai.in';

        console.log('Instamojo webhook verified:', { paymentId, status, amount });

        if (status !== 'Credit') {
            if (buyerEmail) {
                try {
                    await sendEmail({
                        to: buyerEmail,
                        subject: '⚠️ Payment Transaction Failed - SmartFit AI',
                        html: paymentFailedTemplate('Your payment was not completed.', `${siteUrl}/pricing`),
                        type: 'payment_failed'
                    });
                } catch (emailErr) {
                    console.error('Failed to send payment failure email:', emailErr);
                }
            }
            return respond({ success: false, message: 'Payment not credited' });
        }

        if (!paymentId || !buyerEmail || !Number.isFinite(amount) || amount <= 0) {
            console.error('Missing or invalid payment fields:', { paymentId, amount });
            return respond({ success: false, message: 'Missing required fields' }, 400);
        }

        const supabase = createClient(
            Deno.env.get('SUPABASE_URL')!,
            Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
        );

        // One database transaction: record the payment and grant access, or neither.
        const plan = planForAmount(amount);
        const { data: result, error } = await supabase.rpc('process_instamojo_payment', {
            p_payment_id: paymentId,
            p_buyer_email: buyerEmail,
            p_amount: amount,
            p_purpose: purpose,
            p_duration_days: plan?.days ?? null,
            p_billing_cycle: plan?.billingCycle ?? null
        });
        if (error) throw error;

        if (result.status === 'duplicate') {
            return respond({ success: true, message: 'Payment already processed' });
        }

        if (result.status !== 'activated') {
            // Kept in instamojo_payments for someone to resolve by hand.
            console.error('Payment needs manual review:', { paymentId, reason: result.status });
            return respond({ success: true, message: 'Payment recorded for manual review' });
        }

        // The payment is committed, so nothing below may fail the webhook.
        try {
            const { error: paymentError } = await supabase.from('payments').insert({
                user_id: result.user_id,
                subscription_id: result.subscription_id,
                stripe_payment_intent_id: paymentId,
                amount: Math.round(amount * 100), // in paise
                currency: 'inr',
                status: 'succeeded',
                description: purpose || 'Instamojo Plan Subscription Payment'
            });
            if (paymentError) console.error('Error inserting payment log:', paymentError);

            const formattedAmount = `₹${amount.toFixed(2)}`;
            const renewalDate = new Date(result.current_period_end)
                .toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' }) + ' IST';
            const invoiceUrl = `${siteUrl}/app/profile`;

            await sendEmail({
                to: buyerEmail,
                subject: '🎉 Subscription Confirmed! Welcome to SmartFit AI Premium',
                html: subscriptionConfirmationTemplate('Premium', formattedAmount, paymentId, renewalDate, invoiceUrl),
                type: 'subscription_confirmation'
            });
            await sendEmail({
                to: buyerEmail,
                subject: '✔️ Payment Successful Receipt - SmartFit AI',
                html: paymentSuccessTemplate(formattedAmount, 'Premium', paymentId, invoiceUrl),
                type: 'payment_success'
            });
        } catch (followUpErr) {
            console.error('Payment processed, but follow-up failed:', followUpErr);
        }

        return respond({ success: true, message: 'Subscription activated' });
    } catch (error: unknown) {
        // A 500 lets Instamojo retry; the payment was not recorded.
        console.error('Webhook error:', error);
        return respond({ success: false, message: 'Internal error' }, 500);
    }
});
