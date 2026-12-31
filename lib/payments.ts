import "server-only";
import { asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { paymentMethods, type PaymentMethod } from "@/db/schema";
import { getSettings } from "./settings";
import { stripeConfigured } from "./stripe";

export type PaymentOptions = {
  /** Card checkout is on in settings and the school's Stripe keys are set. */
  card: boolean;
  /** Add the card processing fee line at checkout. */
  cardFee: boolean;
  /** Active manual methods (Zelle, Venmo, cash…), in display order. */
  methods: PaymentMethod[];
};

/** How customers of this school can pay. */
export async function getPaymentOptions(): Promise<PaymentOptions> {
  const s = await getSettings();
  let methods: PaymentMethod[] = [];
  try {
    methods = await db.query.paymentMethods.findMany({
      where: eq(paymentMethods.active, true),
      orderBy: [asc(paymentMethods.sortOrder), asc(paymentMethods.id)],
    });
  } catch {
    methods = []; // table not migrated yet
  }
  const card = s.cardPaymentsEnabled && (await stripeConfigured());
  return { card, cardFee: card && s.cardFeeToCustomer, methods };
}

/** "Zelle", "Zelle or Venmo", "Zelle, Venmo or Cash". */
export function joinOr(labels: string[]): string {
  if (labels.length <= 1) return labels.join("");
  return `${labels.slice(0, -1).join(", ")} or ${labels[labels.length - 1]}`;
}

/** Ready-made starting points for the "add a method" form. */
export const METHOD_PRESETS: Record<
  string,
  { label: string; recipientHint: string; askForReference: boolean; referenceLabel: string | null }
> = {
  zelle: { label: "Zelle", recipientHint: "Email or phone registered with Zelle", askForReference: true, referenceLabel: "Zelle confirmation number" },
  venmo: { label: "Venmo", recipientHint: "@your-venmo-handle", askForReference: true, referenceLabel: "Venmo transaction ID" },
  paypal: { label: "PayPal", recipientHint: "PayPal email or paypal.me link", askForReference: true, referenceLabel: "PayPal transaction ID" },
  cashapp: { label: "Cash App", recipientHint: "$cashtag", askForReference: true, referenceLabel: "Cash App reference" },
  bank_transfer: { label: "Bank transfer", recipientHint: "Account name, number and routing / IBAN", askForReference: true, referenceLabel: "Transfer reference" },
  cash: { label: "Cash", recipientHint: "e.g. Front desk, before your class", askForReference: false, referenceLabel: null },
  other: { label: "", recipientHint: "Where or how to pay", askForReference: false, referenceLabel: null },
};
