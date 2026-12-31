import "server-only";
import Stripe from "stripe";
import { currentSchool, isHomeSchool, type School } from "./tenant";
import { openSecret } from "./secretBox";

/**
 * Each school takes card payments into its own Stripe account. A school's
 * keys are saved (encrypted) on Admin → Payments; Holistic Rhythm keeps
 * using the keys in the environment. A school with no keys has card
 * payments off — never anyone else's account.
 */
export type StripeKeys = { secretKey: string; publishableKey: string | null; webhookSecret: string | null };

export function stripeKeysFor(school: School): StripeKeys | null {
  const secretKey = openSecret(school.stripeSecretKey);
  if (secretKey) {
    return {
      secretKey,
      publishableKey: school.stripePublishableKey,
      webhookSecret: openSecret(school.stripeWebhookSecret),
    };
  }
  if (isHomeSchool(school) && process.env.STRIPE_SECRET_KEY) {
    return {
      secretKey: process.env.STRIPE_SECRET_KEY,
      publishableKey: process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY || null,
      webhookSecret: process.env.STRIPE_WEBHOOK_SECRET || null,
    };
  }
  return null;
}

const clients = new Map<string, Stripe>();

/** The current school's Stripe client. Throws if the school hasn't connected Stripe. */
export async function getStripe(): Promise<Stripe> {
  const keys = stripeKeysFor(await currentSchool());
  if (!keys) throw new Error("Stripe isn't connected for this school.");
  let client = clients.get(keys.secretKey);
  if (!client) {
    client = new Stripe(keys.secretKey, { apiVersion: "2024-06-20" });
    clients.set(keys.secretKey, client);
  }
  return client;
}

export async function stripeConfigured(): Promise<boolean> {
  return stripeKeysFor(await currentSchool()) !== null;
}

/** For the browser's checkout form. */
export async function stripePublishableKey(): Promise<string | null> {
  return stripeKeysFor(await currentSchool())?.publishableKey ?? null;
}

export async function stripeWebhookSecret(): Promise<string | null> {
  return stripeKeysFor(await currentSchool())?.webhookSecret ?? null;
}
