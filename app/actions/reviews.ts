"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { reviews, studioSettings, users } from "@/db/schema";
import { requireAccountHolder, requireAdmin } from "@/lib/guards";
import { logAudit } from "@/lib/logging";
import { EXTRA_MAX, REVIEW_MAX, REVIEW_MIN, SHARE_PLATFORMS, cleanHandle, safeUrl, shortName, type SharePlatform } from "@/lib/reviews";

/** A customer writes (or updates) their one review. Always the logged-in person, never a child. */
export async function saveReview(formData: FormData) {
  const session = await requireAccountHolder();
  if (session.role !== "customer") redirect("/portal");
  const me = await db.query.users.findFirst({ where: eq(users.id, session.userId) });
  if (!me || me.parentUserId) redirect("/portal");

  const rating = Number(formData.get("rating"));
  const body = String(formData.get("body") || "").trim().replace(/\r\n/g, "\n");
  const energy = String(formData.get("energy") || "").trim().replace(/\r\n/g, "\n") || null;
  const instructor = String(formData.get("instructor") || "").trim().replace(/\r\n/g, "\n") || null;
  const allowOnWebsite = formData.get("allowOnWebsite") === "on";
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) redirect("/portal/review?error=rating");
  if (body.length < REVIEW_MIN) redirect("/portal/review?error=short");
  if (body.length > REVIEW_MAX) redirect("/portal/review?error=long");
  if ((energy?.length ?? 0) > EXTRA_MAX || (instructor?.length ?? 0) > EXTRA_MAX) redirect("/portal/review?error=long");

  const values = { rating, body, energy, instructor, allowOnWebsite, displayName: shortName(me.name), updatedAt: new Date() };
  await db
    .insert(reviews)
    .values({ userId: me.id, ...values })
    .onConflictDoUpdate({ target: reviews.userId, set: values });
  await logAudit({ actorId: me.id, actorName: me.name, action: "save_review", targetType: "review", details: { rating, allowOnWebsite } });
  revalidatePath("/portal/review");
  revalidatePath("/admin/reviews");
  // The sites they ticked "also post on": walked through one by one on the next screen.
  const postTo = formData.getAll("postTo").map(String).filter((p): p is SharePlatform => SHARE_PLATFORMS.includes(p as SharePlatform));
  redirect(`/portal/review?saved=1${postTo.length ? `&post=${[...new Set(postTo)].join(",")}` : ""}`);
}

/** Remembers which "post it there too" button they tapped (shown to staff). */
export async function markReviewShared(platform: string) {
  const session = await requireAccountHolder();
  if (!SHARE_PLATFORMS.includes(platform as SharePlatform)) return;
  await db
    .update(reviews)
    .set({ sharedTo: sql`(select array(select distinct unnest(${reviews.sharedTo} || array[${platform}::text])))` })
    .where(eq(reviews.userId, session.userId));
}

// ---------- admin ----------

export async function saveReviewLinks(formData: FormData) {
  const admin = await requireAdmin();
  const raw = {
    google: String(formData.get("googleReviewUrl") || "").trim(),
    facebook: String(formData.get("facebookReviewUrl") || "").trim(),
    yelp: String(formData.get("yelpUrl") || "").trim(),
    instagram: String(formData.get("instagramHandle") || "").trim(),
  };
  const values = {
    googleReviewUrl: raw.google ? safeUrl(raw.google) : null,
    facebookReviewUrl: raw.facebook ? safeUrl(raw.facebook) : null,
    yelpUrl: raw.yelp ? safeUrl(raw.yelp) : null,
    instagramHandle: raw.instagram ? cleanHandle(raw.instagram) : null,
  };
  if ((raw.google && !values.googleReviewUrl) || (raw.facebook && !values.facebookReviewUrl) || (raw.yelp && !values.yelpUrl)) {
    redirect("/admin/reviews?error=link");
  }
  if (raw.instagram && !values.instagramHandle) redirect("/admin/reviews?error=handle");
  const row = await db.query.studioSettings.findFirst();
  if (!row) redirect("/admin/reviews?error=settings");
  await db.update(studioSettings).set({ ...values, updatedAt: new Date() }).where(eq(studioSettings.id, row.id));
  await logAudit({ actorId: admin.userId, actorName: admin.name, action: "save_review_links", targetType: "settings", details: values });
  revalidatePath("/admin/reviews");
  revalidatePath("/portal/review");
  redirect("/admin/reviews?saved=links");
}

/** Hide a review from the website for its content only (never its rating), or show it again. */
export async function setReviewHidden(formData: FormData) {
  const admin = await requireAdmin();
  const id = Number(formData.get("id"));
  const hidden = formData.get("hidden") === "1";
  const reason = String(formData.get("reason") || "").trim().slice(0, 200);
  if (!id) redirect("/admin/reviews");
  if (hidden && !reason) redirect("/admin/reviews?error=reason");
  await db.update(reviews).set({ hidden, hiddenReason: hidden ? reason : null }).where(eq(reviews.id, id));
  await logAudit({ actorId: admin.userId, actorName: admin.name, action: hidden ? "hide_review" : "show_review", targetType: "review", targetId: id, details: { reason } });
  revalidatePath("/admin/reviews");
  redirect(`/admin/reviews?saved=${hidden ? "hidden" : "shown"}`);
}
