import "server-only";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { reviews } from "@/db/schema";
import type { StudioSettings } from "@/db/schema";

export const REVIEW_MIN = 10;
export const REVIEW_MAX = 2500; // the main answer
export const EXTRA_MAX = 1200; // each extra question
// Google allows about 4,000 characters, so the joined review always fits.

/** The three answers as one review, one paragraph each (what's shown and posted). */
export function fullReviewText(r: { body: string; energy?: string | null; instructor?: string | null }): string {
  return [r.body, r.energy, r.instructor].map((p) => (p ?? "").trim()).filter(Boolean).join("\n\n");
}
export const SHARE_PLATFORMS = ["google", "facebook", "yelp", "instagram"] as const;
export type SharePlatform = (typeof SHARE_PLATFORMS)[number];

/** "Priya Sharma" → "Priya S." — what the website shows. */
export function shortName(full: string): string {
  const parts = full.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 40);
  return `${parts[0].slice(0, 40)} ${parts[parts.length - 1][0].toUpperCase()}.`;
}

export function cleanHandle(h: string | null | undefined): string | null {
  const v = (h ?? "").trim().replace(/^@/, "").replace(/^https?:\/\/(www\.)?instagram\.com\//, "").replace(/\/.*$/, "");
  return /^[A-Za-z0-9._]{1,30}$/.test(v) ? v : null;
}

/** Only http(s) links are used as "post it there" buttons. */
export function safeUrl(u: string | null | undefined): string | null {
  const v = (u ?? "").trim();
  if (!v) return null;
  try {
    const url = new URL(v);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

/** The buttons on the "post it there too" step, in order; a link left blank is skipped. */
export function shareTargets(s: StudioSettings) {
  const ig = cleanHandle(s.instagramHandle);
  return [
    { id: "google" as const, label: "Google", url: safeUrl(s.googleReviewUrl) },
    { id: "facebook" as const, label: "Facebook", url: safeUrl(s.facebookReviewUrl) },
    { id: "yelp" as const, label: "Yelp", url: safeUrl(s.yelpUrl) },
    { id: "instagram" as const, label: "Instagram", url: ig ? `https://www.instagram.com/${ig}/` : null, handle: ig },
  ].filter((t) => t.url);
}

/** Reviews for the public website: every rating, unless staff hid it for its content. */
export async function publicReviews(limit = 30) {
  const rows = await db.query.reviews.findMany({
    where: and(eq(reviews.allowOnWebsite, true), eq(reviews.hidden, false)),
    orderBy: [desc(reviews.createdAt)],
    limit,
  });
  return rows.map((r) => ({ name: r.displayName, rating: r.rating, text: fullReviewText(r), date: r.createdAt.toISOString().slice(0, 10) }));
}
