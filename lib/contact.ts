// Contact-detail rules shared by every form that saves a person's name,
// email or phone — signup, friend invites, profile edits, and the admin
// customer/instructor forms. No server-only imports: the forms use the
// browser pattern below and the server actions enforce the same rules.

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * For <input type="tel" pattern=…>: a 10-digit US number in any common
 * format — (469) 555-0123, 469-555-0123, 469.555.0123, +1 469 555 0123 —
 * or an international number starting with + and its country code
 * (+91 84839 15469), so the browser blocks submitting an email or a
 * partial number in the phone field. The server re-checks with
 * isValidPhone. (Browsers apply this with the strict "v" regex flag, so
 * ( ) - are escaped inside the character class.)
 */
export const PHONE_INPUT_PATTERN = String.raw`\s*(\+?1[\s.\-]*)?\(?[2-9]\d{2}\)?[\s.\-]*\d{3}[\s.\-]*\d{4}\s*|\s*\+(?!1)\d[\d\s.\-\(\)]{6,20}\s*`;
export const PHONE_INPUT_TITLE =
  "A 10-digit US phone number, e.g. (469) 555-0123 — or + and the country code for an international number";

/** Digits only, with a leading US country code (1) dropped: "+1 (510) 374-0783" → "5103740783". */
export function normalizePhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  return digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
}

/** Starts with + and a country code other than the US/Canada's 1. */
function isInternational(raw: string): boolean {
  return /^\+(?!1)\d/.test(raw.trim());
}

/**
 * A phone is valid when it's only phone characters and either a 10-digit
 * US number (after any +1), or an international number written with + and
 * its country code (8–15 digits in all, the E.164 range).
 */
export function isValidPhone(raw: string): boolean {
  const trimmed = raw.trim();
  if (!/^[\d\s().+\-]+$/.test(trimmed) || trimmed.indexOf("+") > 0) return false;
  const digits = trimmed.replace(/\D/g, "");
  if (isInternational(trimmed)) return digits.length >= 8 && digits.length <= 15;
  // Written with +1 → exactly 11 digits, so "+1 469 555 012" can't sneak
  // through as a 10-digit number that just happens to start with the 1.
  if (trimmed.startsWith("+") && digits.length !== 11) return false;
  // US/Canada numbers: 10 digits, and area codes never start with 0 or 1.
  const national = normalizePhone(trimmed);
  return national.length === 10 && /^[2-9]/.test(national);
}

/**
 * The one stored/displayed format: "5103740783" → "(510) 374-0783" for US
 * numbers; an international number keeps its + and country code, with
 * spacing tidied ("+91  84839-15469" → "+91 84839 15469").
 */
export function formatPhone(raw: string): string {
  const trimmed = raw.trim();
  if (isInternational(trimmed)) return trimmed.replace(/[().\-]/g, " ").replace(/\s+/g, " ").trim();
  const d = normalizePhone(trimmed);
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : trimmed;
}

export function isValidEmail(raw: string): boolean {
  return EMAIL_RE.test(raw.trim());
}

/** At least 2 characters and some letters — catches blanks, initials-only typos, and numbers. */
export function isValidName(raw: string): boolean {
  const name = raw.trim();
  return name.length >= 2 && /[a-zA-Z]/.test(name);
}

/**
 * The first problem with a set of contact details, as a short error code
 * for a ?error= redirect (each page maps it to a message), or null if all
 * good. Phone can be optional (e.g. instructors), but if given it must be
 * a real number.
 */
export function contactErrorCode(fields: {
  name?: string;
  email?: string;
  phone?: string;
  phoneOptional?: boolean;
}): "invalid_name" | "invalid_email" | "invalid_phone" | null {
  if (fields.name !== undefined && !isValidName(fields.name)) return "invalid_name";
  if (fields.email !== undefined && !isValidEmail(fields.email)) return "invalid_email";
  if (fields.phone !== undefined) {
    const phone = fields.phone.trim();
    if (phone ? !isValidPhone(phone) : !fields.phoneOptional) return "invalid_phone";
  }
  return null;
}

/** Messages for contactErrorCode, for each page's error banner. */
export const CONTACT_ERROR_MESSAGES = {
  invalid_name: "Enter a full name (at least 2 letters).",
  invalid_email: "That email address doesn't look right — check it for typos.",
  invalid_phone:
    "Enter a 10-digit phone number, e.g. (469) 555-0123 (or + and the country code for an international number) — not an email or a partial number.",
} as const;

/** A child on a parent's account has a placeholder email (see lib/family.ts); show that plainly. */
export function shownEmail(email: string): string {
  return email.toLowerCase().endsWith("@family.invalid") ? "child · emails go to parent" : email;
}
