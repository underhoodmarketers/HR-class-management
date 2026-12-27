// ClassPass / Gympass (Wellhub) partner platforms — customers who book and
// pay through those apps but still need a profile and a signed waiver
// here. Client-safe (no server imports): used by the public registration
// form, the check-in pickers and the admin labels.

export const PARTNER_PLATFORMS = {
  classpass: "ClassPass",
  gympass: "Gympass (Wellhub)",
} as const;

export type PartnerPlatform = keyof typeof PARTNER_PLATFORMS;

export function isPartnerPlatform(value: unknown): value is PartnerPlatform {
  return typeof value === "string" && value in PARTNER_PLATFORMS;
}

/** "ClassPass" / "Gympass (Wellhub)", or null for anything else. */
export function partnerLabel(value: string | null | undefined): string | null {
  return isPartnerPlatform(value) ? PARTNER_PLATFORMS[value] : null;
}
