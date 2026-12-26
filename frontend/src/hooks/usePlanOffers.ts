import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { PaymentPlan } from "@/config/payments";

interface PlanOffer {
  plan_id: string;
  price: number;
  label: string;
  ends_at: string;
}

/** Applies any offer running right now to a plan. The server charges the same price. */
export function usePlanOffers() {
  const [offers, setOffers] = useState<PlanOffer[]>([]);

  useEffect(() => {
    supabase.rpc("current_offers").then(({ data, error }) => {
      if (error) console.error("Could not load offers:", error.message);
      else setOffers(data);
    });
  }, []);

  const withOffer = useCallback(
    (plan: PaymentPlan): PaymentPlan => {
      const offer = offers.find((o) => o.plan_id === plan.id);
      if (!offer) return plan;

      const lastDay = new Date(new Date(offer.ends_at).getTime() - 1).toLocaleDateString("en-IN", {
        day: "numeric",
        month: "short",
        timeZone: "Asia/Kolkata",
      });
      return {
        ...plan,
        price: `₹${offer.price}`,
        originalPrice: plan.price,
        badge: offer.label,
        offerEnds: `Offer ends ${lastDay}`,
      };
    },
    [offers]
  );

  return { withOffer };
}
