import "server-only";
import { cache } from "react";
import { db } from "@/db";
import type { StudioSettings } from "@/db/schema";

/**
 * Neutral values used only before a school's settings row exists (a fresh
 * copy before /setup). Every real school has its own row.
 */
export const DEFAULT_SETTINGS: StudioSettings = {
  id: 0,
  name: "Studio",
  tagline: null,
  logoDataUrl: null,
  logoScale: 100,
  brandColor: "#C2185B",
  accentColor: "#FF7B00",
  contactEmail: null,
  contactPhone: null,
  websiteUrl: null,
  emailFromName: null,
  replyToEmail: null,
  instructorRateCents: 2500,
  classpassEnabled: false,
  gympassEnabled: false,
  cardPaymentsEnabled: true,
  cardFeeToCustomer: true,
  updatedAt: new Date(0),
};

/**
 * The school's settings, read once per request. Falls back to the defaults
 * if the settings row (or the table, before its migration runs) is missing,
 * so the app never breaks over branding.
 */
export const getSettings = cache(async (): Promise<StudioSettings> => {
  try {
    return (await db.query.studioSettings.findFirst()) ?? DEFAULT_SETTINGS;
  } catch {
    return DEFAULT_SETTINGS;
  }
});
