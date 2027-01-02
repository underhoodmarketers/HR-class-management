import "server-only";
import { Resend } from "resend";
import { getSettings } from "./settings";
import { currentSchool, isHomeSchool } from "./tenant";
import { formatMoney } from "./utils";
import { deliverableAddresses } from "./family";

/**
 * Who emails come from, per the school's settings. The sending address must
 * be on a domain verified with Resend: the school's own address if one is
 * set up for it, else the platform's shared PLATFORM_EMAIL_FROM (Holistic
 * Rhythm keeps EMAIL_FROM_ADDRESS);
 * the school's name is the display name and replies go to the school's own
 * inbox. teamEmail gets a copy of reminder emails.
 */
export async function studioSender() {
  const s = await getSettings();
  const school = await currentSchool();
  const address =
    school.emailFromAddress ||
    (isHomeSchool(school)
      ? process.env.EMAIL_FROM_ADDRESS || "team@myholisticrhythm.com"
      : process.env.PLATFORM_EMAIL_FROM || process.env.EMAIL_FROM_ADDRESS || "team@myholisticrhythm.com");
  const displayName = (s.emailFromName || s.name).replace(/[<>"]/g, "");
  const replyTo = s.replyToEmail || s.contactEmail || undefined;
  return { name: s.name, from: `${displayName} <${address}>`, replyTo, teamEmail: replyTo };
}

// Instantiated lazily so the app can boot without Resend configured yet.
const resendClient = new Resend(process.env.RESEND_API_KEY || "re_placeholder");

type SendOptions = Parameters<typeof resendClient.emails.send>[0];
const asList = (v: string | string[] | undefined) => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

/**
 * Every email goes through here: a family member's placeholder address
 * (lib/family.ts) is swapped for their parent's, so mail about a child
 * reaches the parent. Nothing is sent if no real address is left.
 */
const resend = {
  emails: {
    async send(opts: SendOptions) {
      const to = await deliverableAddresses(asList(opts.to as string | string[]));
      const bcc = await deliverableAddresses(asList(opts.bcc as string | string[] | undefined));
      if (to.length === 0 && bcc.length === 0) return { data: null, error: null };
      return resendClient.emails.send({
        ...opts,
        to: to.length ? to : (opts.from as string),
        ...(bcc.length ? { bcc } : { bcc: undefined }),
      } as SendOptions);
    },
  },
};

export function emailConfigured() {
  return Boolean(process.env.RESEND_API_KEY);
}

export async function sendPasswordResetEmail(to: string, resetUrl: string) {
  if (!emailConfigured()) {
    console.warn(`RESEND_API_KEY not set — skipped password reset email to ${to}: ${resetUrl}`);
    return;
  }
  const sender = await studioSender();
  await resend.emails.send({
    from: sender.from,
    replyTo: sender.replyTo,
    to,
    subject: `Reset your ${sender.name} password`,
    html: `
      <p>Someone requested a password reset for your ${sender.name} account.</p>
      <p><a href="${resetUrl}">Click here to set a new password</a>. This link expires in 1 hour.</p>
      <p>If you didn't request this, you can safely ignore this email.</p>
    `,
  });
}

/** A direct, personal email to one customer — "to" is the customer themselves. */
export async function sendSingleEmail(from: string, to: string, subject: string, body: string, replyTo?: string): Promise<void> {
  if (!emailConfigured()) {
    console.warn(`RESEND_API_KEY not set — skipped email to ${to}`);
    return;
  }
  const html = body
    .split("\n")
    .map((line) => `<p>${line.trim() ? line : "&nbsp;"}</p>`)
    .join("");
  await resend.emails.send({ from, to, subject, html, replyTo });
}

/**
 * Sends one message per batch of recipients, with the real addresses in
 * bcc (so nobody sees the rest of the list) and "to" set to the sender
 * itself. Batched to stay comfortably under email providers' per-message
 * recipient limits.
 */
export async function sendBulkEmail(
  from: string,
  recipients: string[],
  subject: string,
  body: string,
  replyTo?: string
): Promise<{ sent: number }> {
  if (!emailConfigured()) {
    console.warn(`RESEND_API_KEY not set — skipped bulk email to ${recipients.length} recipients`);
    return { sent: 0 };
  }
  if (recipients.length === 0) return { sent: 0 };

  const html = body
    .split("\n")
    .map((line) => `<p>${line.trim() ? line : "&nbsp;"}</p>`)
    .join("");

  const BATCH_SIZE = 45;
  let sent = 0;
  for (let i = 0; i < recipients.length; i += BATCH_SIZE) {
    const batch = recipients.slice(i, i + BATCH_SIZE);
    await resend.emails.send({ from, to: from, bcc: batch, subject, html, replyTo });
    sent += batch.length;
  }
  return { sent };
}

export async function sendPackagePurchaseEmail(
  to: string,
  details: {
    name: string;
    packageName: string;
    credits: number | null; // null = unlimited
    priceCents: number;
    portalUrl: string;
  }
) {
  if (!emailConfigured()) {
    console.warn(`RESEND_API_KEY not set — skipped purchase confirmation email to ${to}`);
    return;
  }
  const { name, packageName, credits, priceCents, portalUrl } = details;
  const classesLine = credits === null ? "Unlimited classes" : `${credits} class${credits === 1 ? "" : "es"}`;
  const amount = formatMoney(priceCents);

  const sender = await studioSender();
  await resend.emails.send({
    from: sender.from,
    replyTo: sender.replyTo,
    to,
    subject: `Payment confirmed — ${packageName}`,
    html: `
      <p>Hi ${name},</p>
      <p>Thanks for your purchase! Here's what you got:</p>
      <ul>
        <li><strong>Package:</strong> ${packageName}</li>
        <li><strong>Classes:</strong> ${classesLine}</li>
        <li><strong>Amount charged:</strong> ${amount}</li>
      </ul>
      <p><a href="${portalUrl}">Log in to your member portal</a> using this email address to book classes.</p>
      <p>A few things to know before your first class:</p>
      <ol>
        <li>Bring water, and wear comfy shoes and clothes.</li>
        <li>Come 5 minutes early to get situated.</li>
        <li>Book a class before you come — your package activates from the day of your first booked class, so there's no rush to use it before then.</li>
      </ol>
      <p>See you soon!</p>
    `,
  });
}

export async function sendDropInInviteEmail(
  to: string,
  details: { friendName: string; inviterName: string; inviteUrl: string }
) {
  if (!emailConfigured()) {
    console.warn(`RESEND_API_KEY not set — skipped Drop-In invite email to ${to}`);
    return;
  }
  const { friendName, inviterName, inviteUrl } = details;
  const sender = await studioSender();
  await resend.emails.send({
    from: sender.from,
    replyTo: sender.replyTo,
    to,
    subject: `${inviterName} got you a Drop-In class at ${sender.name}`,
    html: `
      <p>Hi ${friendName},</p>
      <p><strong>${inviterName}</strong> picked up a Drop-In class for you at ${sender.name}!</p>
      <p><a href="${inviteUrl}">Finish setting up your account</a> to sign our liability waiver and book your class. This link is just for you — it creates your own login, separate from ${inviterName}'s.</p>
      <p>See you soon!</p>
    `,
  });
}

export async function sendMembershipReminderEmail(
  to: string,
  details: { name: string; packageName: string; endsAt: string; portalUrl: string }
) {
  if (!emailConfigured()) {
    console.warn(`RESEND_API_KEY not set — skipped expiry reminder email to ${to}`);
    return;
  }
  const { name, packageName, endsAt, portalUrl } = details;
  const sender = await studioSender();
  await resend.emails.send({
    from: sender.from,
    replyTo: sender.replyTo,
    to,
    bcc: sender.teamEmail,
    subject: `Your ${packageName} package expires in 7 days`,
    html: `
      <p>Hi ${name},</p>
      <p>Just a heads up — your <strong>${packageName}</strong> package expires on <strong>${endsAt}</strong>, one week from today.</p>
      <p><a href="${portalUrl}">Renew your package</a> to keep booking classes without a gap.</p>
      <p>See you in class!</p>
    `,
  });
}

export async function sendMembershipExpiredEmail(
  to: string,
  details: { name: string; packageName: string; portalUrl: string }
) {
  if (!emailConfigured()) {
    console.warn(`RESEND_API_KEY not set — skipped expired email to ${to}`);
    return;
  }
  const { name, packageName, portalUrl } = details;
  const sender = await studioSender();
  await resend.emails.send({
    from: sender.from,
    replyTo: sender.replyTo,
    to,
    bcc: sender.teamEmail,
    subject: `Your ${packageName} package has expired`,
    html: `
      <p>Hi ${name},</p>
      <p>Your <strong>${packageName}</strong> package expires today, so you won't be able to book new classes until you renew.</p>
      <p><a href="${portalUrl}">Renew your package</a> to keep dancing with us.</p>
      <p>Hope to see you back soon!</p>
    `,
  });
}
