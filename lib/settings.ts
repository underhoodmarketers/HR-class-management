import "server-only";
import { cache } from "react";
import { db } from "@/db";
import type { StudioSettings } from "@/db/schema";

/** Built-in values used until a school saves its own settings. */
export const DEFAULT_SETTINGS: StudioSettings = {
  id: 0,
  name: "Holistic Rhythm",
  tagline: "Bollywood dance fitness",
  logoDataUrl: null,
  logoScale: 100,
  brandColor: "#C2185B",
  accentColor: "#FF7B00",
  contactEmail: "team@myholisticrhythm.com",
  contactPhone: null,
  websiteUrl: "https://myholisticrhythm.com",
  emailFromName: "Holistic Rhythm",
  replyToEmail: "team@myholisticrhythm.com",
  instructorRateCents: 2500,
  classpassEnabled: true,
  gympassEnabled: true,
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
