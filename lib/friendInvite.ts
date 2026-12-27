// Shared by the Drop-In checkout form (instant, per-field messages) and the
// server checkout action (the real enforcement) — no server-only imports,
// so both sides apply exactly the same rules.

export type FriendDetails = { name: string; phone: string; email: string };
export type FriendFieldErrors = Partial<Record<keyof FriendDetails, string>>;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Digits only, with a leading US country code (1) dropped: "+1 (510) 374-0783" → "5103740783". */
export function normalizePhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  return digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
}

/** "5103740783" → "(510) 374-0783", for a consistent stored/displayed format. */
export function formatPhone(raw: string): string {
  const d = normalizePhone(raw);
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : raw.trim();
}

/**
 * Per-field problems with one friend's details: a real full name, a
 * 10-digit US phone number, and a deliverable-looking email (that's where
 * their invite goes, so a typo means they never get it).
 */
export function validateFriendFields(f: FriendDetails): FriendFieldErrors {
  const errors: FriendFieldErrors = {};
  const name = f.name.trim();
  if (!name) errors.name = "Enter their full name.";
  else if (name.length < 2 || !/[a-zA-Z]/.test(name)) errors.name = "Enter a real name.";

  const phone = f.phone.trim();
  if (!phone) errors.phone = "Enter their phone number.";
  else if (normalizePhone(phone).length !== 10) errors.phone = "Enter a 10-digit phone number.";

  const email = f.email.trim();
  if (!email) errors.email = "Enter their email — their invite goes here.";
  else if (!EMAIL_RE.test(email)) errors.email = "That email doesn't look right.";

  return errors;
}

/**
 * Problems across the whole group: each friend needs their own email (one
 * invite, one account each), and it can't be the buyer's own.
 */
export function validateFriendGroup(friends: FriendDetails[], buyerEmail?: string): FriendFieldErrors[] {
  const buyer = buyerEmail?.trim().toLowerCase();
  const seen = new Map<string, number>();
  return friends.map((f, i) => {
    const errors = validateFriendFields(f);
    const email = f.email.trim().toLowerCase();
    if (!errors.email && email) {
      if (buyer && email === buyer) errors.email = "That's your email — enter your friend's own.";
      else if (seen.has(email)) errors.email = `Same email as friend ${(seen.get(email) ?? 0) + 1} — each friend needs their own.`;
      else seen.set(email, i);
    }
    return errors;
  });
}

export const hasFriendErrors = (all: FriendFieldErrors[]) => all.some((e) => Object.keys(e).length > 0);
