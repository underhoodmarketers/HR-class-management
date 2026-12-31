"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { paymentMethods, studioSettings } from "@/db/schema";
import { requireAdmin } from "@/lib/guards";
import { logAudit } from "@/lib/logging";
import { DEFAULT_SETTINGS } from "@/lib/settings";
import { METHOD_PRESETS } from "@/lib/payments";
import { currentSchool, isHomeSchool, updateSchoolRow } from "@/lib/tenant";
import { sealSecret } from "@/lib/secretBox";

const PAGE = "/admin/zelle";

function refresh() {
  revalidatePath(PAGE);
  revalidatePath("/portal/packages");
}

function text(formData: FormData, key: string, max: number): string | null {
  const v = String(formData.get(key) ?? "").trim().slice(0, max);
  return v || null;
}

/** Card payments on/off and whether the processing fee is passed on. */
export async function saveCardSettings(formData: FormData) {
  const admin = await requireAdmin();
  const cardPaymentsEnabled = formData.get("cardPaymentsEnabled") === "on";
  const cardFeeToCustomer = formData.get("cardFeeToCustomer") === "on";
  const current = await db.query.studioSettings.findFirst();
  if (current) {
    await db
      .update(studioSettings)
      .set({ cardPaymentsEnabled, cardFeeToCustomer, updatedAt: new Date() })
      .where(eq(studioSettings.id, current.id));
  } else {
    const { id: _id, ...defaults } = DEFAULT_SETTINGS;
    await db.insert(studioSettings).values({ ...defaults, cardPaymentsEnabled, cardFeeToCustomer, updatedAt: new Date() });
  }
  await logAudit({
    actorId: admin.userId,
    actorName: admin.name,
    action: "update_card_settings",
    targetType: "studio_settings",
    details: { cardPaymentsEnabled, cardFeeToCustomer },
  });
  refresh();
  redirect(`${PAGE}?saved=card`);
}

/** Creates a payment method, or updates one when an id is sent. */
export async function savePaymentMethod(formData: FormData) {
  const admin = await requireAdmin();
  const id = Number(formData.get("id")) || null;
  const kind = String(formData.get("kind") ?? "other");
  const preset = METHOD_PRESETS[kind] ?? METHOD_PRESETS.other;
  const label = text(formData, "label", 60) ?? (preset.label || null);
  if (!label) redirect(`${PAGE}?error=method_label`);
  const askForReference = formData.get("askForReference") === "on";
  const values = {
    kind: kind in METHOD_PRESETS ? kind : "other",
    label,
    recipient: text(formData, "recipient", 200),
    instructions: text(formData, "instructions", 1000),
    askForReference,
    referenceLabel: askForReference ? text(formData, "referenceLabel", 80) ?? preset.referenceLabel : null,
  };

  let methodId = id;
  if (id) {
    await db.update(paymentMethods).set(values).where(eq(paymentMethods.id, id));
  } else {
    const existing = await db.query.paymentMethods.findMany({ columns: { id: true } });
    const [row] = await db
      .insert(paymentMethods)
      .values({ ...values, sortOrder: existing.length })
      .returning({ id: paymentMethods.id });
    methodId = row.id;
  }
  await logAudit({
    actorId: admin.userId,
    actorName: admin.name,
    action: id ? "update_payment_method" : "create_payment_method",
    targetType: "payment_method",
    targetId: methodId ?? undefined,
    details: { label: values.label, kind: values.kind },
  });
  refresh();
  redirect(`${PAGE}?saved=method`);
}

/** Shows or hides a method from customers without deleting it. */
export async function togglePaymentMethod(formData: FormData) {
  const admin = await requireAdmin();
  const id = Number(formData.get("id"));
  const method = id ? await db.query.paymentMethods.findFirst({ where: eq(paymentMethods.id, id) }) : null;
  if (!method) return;
  await db.update(paymentMethods).set({ active: !method.active }).where(eq(paymentMethods.id, id));
  await logAudit({
    actorId: admin.userId,
    actorName: admin.name,
    action: method.active ? "hide_payment_method" : "show_payment_method",
    targetType: "payment_method",
    targetId: id,
    details: { label: method.label },
  });
  refresh();
}

/**
 * Removes a method. Past payment requests keep their method name (stored
 * on each request), so the history still reads correctly.
 */
export async function deletePaymentMethod(formData: FormData) {
  const admin = await requireAdmin();
  const id = Number(formData.get("id"));
  const method = id ? await db.query.paymentMethods.findFirst({ where: eq(paymentMethods.id, id) }) : null;
  if (!method) return;
  await db.delete(paymentMethods).where(eq(paymentMethods.id, id));
  await logAudit({
    actorId: admin.userId,
    actorName: admin.name,
    action: "delete_payment_method",
    targetType: "payment_method",
    targetId: id,
    details: { label: method.label, kind: method.kind },
  });
  refresh();
  redirect(`${PAGE}?saved=deleted`);
}

/**
 * A school connects its own Stripe account by pasting its keys (stored
 * encrypted). Holistic Rhythm's keys live in the environment instead.
 * "Disconnect" clears them, which turns card payments off.
 */
export async function saveStripeKeys(formData: FormData) {
  const admin = await requireAdmin();
  const school = await currentSchool();
  if (isHomeSchool(school)) redirect(`${PAGE}?error=stripe_env`);

  if (formData.get("disconnect") === "1") {
    await updateSchoolRow(school.id, { stripe_secret_key: null, stripe_publishable_key: null, stripe_webhook_secret: null });
    await logAudit({ actorId: admin.userId, actorName: admin.name, action: "disconnect_stripe", targetType: "school", targetId: school.id, details: {} });
    refresh();
    redirect(`${PAGE}?saved=stripe_off`);
  }

  const secretKey = String(formData.get("secretKey") ?? "").trim();
  const publishableKey = String(formData.get("publishableKey") ?? "").trim();
  const webhookSecret = String(formData.get("webhookSecret") ?? "").trim();
  if (!/^(sk|rk)_(live|test)_[A-Za-z0-9]{10,}$/.test(secretKey)) redirect(`${PAGE}?error=stripe_secret`);
  if (!/^pk_(live|test)_[A-Za-z0-9]{10,}$/.test(publishableKey)) redirect(`${PAGE}?error=stripe_publishable`);
  if (!/^whsec_[A-Za-z0-9]{10,}$/.test(webhookSecret)) redirect(`${PAGE}?error=stripe_webhook`);
  if (secretKey.split("_")[1] !== publishableKey.split("_")[1]) redirect(`${PAGE}?error=stripe_mode`);

  await updateSchoolRow(school.id, {
    stripe_secret_key: sealSecret(secretKey),
    stripe_publishable_key: publishableKey,
    stripe_webhook_secret: sealSecret(webhookSecret),
  });
  await logAudit({
    actorId: admin.userId,
    actorName: admin.name,
    action: "connect_stripe",
    targetType: "school",
    targetId: school.id,
    details: { mode: publishableKey.split("_")[1] },
  });
  refresh();
  redirect(`${PAGE}?saved=stripe`);
}
