import "server-only";
import { cache } from "react";
import { db } from "@/db";
import type { StudioSettings } from "@/db/schema";
import { ENV_STUDIO_LOCALE, setServerStudioLocale, type StudioLocale } from "./utils";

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
  timezone: null,
  currency: null,
  locale: null,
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
  let s: StudioSettings;
  try {
    s = (await db.query.studioSettings.findFirst()) ?? DEFAULT_SETTINGS;
  } catch {
    s = DEFAULT_SETTINGS;
  }
  // Dates, times and prices on the server follow the school's choices.
  setServerStudioLocale(localeOf(s));
  return s;
});

/** The school's time zone, currency and format, falling back to the env defaults. */
export function localeOf(s: Pick<StudioSettings, "timezone" | "currency" | "locale">): StudioLocale {
  return {
    timeZone: s.timezone || ENV_STUDIO_LOCALE.timeZone,
    currency: (s.currency || ENV_STUDIO_LOCALE.currency).toUpperCase(),
    locale: s.locale || ENV_STUDIO_LOCALE.locale,
  };
}

/** Loads the settings so dates and prices use the school's locale (for crons, webhooks, actions). */
export async function loadStudioLocale(): Promise<StudioLocale> {
  return localeOf(await getSettings());
}
