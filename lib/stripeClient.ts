"use client";

import { loadStripe, type Stripe } from "@stripe/stripe-js";

declare global {
  interface Window {
    __STRIPE_PK__?: string | null;
  }
}

/**
 * The current school's Stripe.js, loaded once. The publishable key is the
 * school's own, written into the page by app/layout.tsx.
 */
let promise: Promise<Stripe | null> | null = null;
export function schoolStripe(): Promise<Stripe | null> | null {
  if (typeof window === "undefined" || !window.__STRIPE_PK__) return null;
  return (promise ??= loadStripe(window.__STRIPE_PK__));
}
