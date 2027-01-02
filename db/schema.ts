import {
  pgTable,
  serial,
  text,
  varchar,
  timestamp,
  date,
  integer,
  boolean,
  primaryKey,
  index,
  uniqueIndex,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { relations } from "drizzle-orm";

// ---------- School settings (one row) ----------
// Everything a school customises about its own copy of the app: name, logo,
// colours, contact details and email identity. Read through
// lib/settings.ts, which falls back to defaults when the row is missing.
export const studioSettings = pgTable("studio_settings", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 160 }).notNull(),
  tagline: varchar("tagline", { length: 200 }),
  // Uploaded logo stored as a data: URL (small images only, see saveSettings).
  logoDataUrl: text("logo_data_url"),
  // Logo display size as a percentage of the default (50–200).
  logoScale: integer("logo_scale").notNull().default(100),
  brandColor: varchar("brand_color", { length: 7 }).notNull().default("#C2185B"),
  accentColor: varchar("accent_color", { length: 7 }).notNull().default("#FF7B00"),
  contactEmail: varchar("contact_email", { length: 255 }),
  contactPhone: varchar("contact_phone", { length: 40 }),
  websiteUrl: text("website_url"),
  // Display name on outgoing emails, and where customer replies go.
  emailFromName: varchar("email_from_name", { length: 160 }),
  replyToEmail: varchar("reply_to_email", { length: 255 }),
  // Time zone (IANA), currency (ISO 4217) and number/date format (BCP 47).
  // Null = the copy's NEXT_PUBLIC_* environment default (see lib/utils.ts).
  timezone: varchar("timezone", { length: 64 }),
  currency: varchar("currency", { length: 3 }),
  locale: varchar("locale", { length: 20 }),
  // Instructor pay per class held, in cents (used by the pay reports).
  instructorRateCents: integer("instructor_rate_cents").notNull().default(2500),
  // Partner platforms whose members can register and be checked in.
  classpassEnabled: boolean("classpass_enabled").notNull().default(false),
  gympassEnabled: boolean("gympass_enabled").notNull().default(false),
  // Card payments through the school's own Stripe account (keys in env).
  // Off = no card buttons at all; customers use the manual methods below.
  cardPaymentsEnabled: boolean("card_payments_enabled").notNull().default(true),
  // Adds a "card processing fee" line at checkout (see stripeFeeCents).
  cardFeeToCustomer: boolean("card_fee_to_customer").notNull().default(true),
  // Where the portal's review page asks customers to post their review too.
  googleReviewUrl: text("google_review_url"),
  facebookReviewUrl: text("facebook_review_url"),
  yelpUrl: text("yelp_url"),
  instagramHandle: varchar("instagram_handle", { length: 60 }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// ---------- Manual payment methods ----------
// Ways a customer can pay outside the app — Zelle, Venmo, PayPal, a bank
// transfer, cash at the studio, anything. The customer sees the
// instructions, says they've paid, and an admin approves it (stored in
// zelle_payments, which now holds every manual payment request).
export const paymentMethods = pgTable("payment_methods", {
  id: serial("id").primaryKey(),
  // zelle | venmo | paypal | cashapp | bank_transfer | cash | other
  kind: varchar("kind", { length: 20 }).notNull().default("other"),
  label: varchar("label", { length: 60 }).notNull(), // shown as "Pay with <label>"
  // Where to send it: a handle, email, phone or account details.
  recipient: varchar("recipient", { length: 200 }),
  instructions: text("instructions"),
  // Ask the customer for a reference (e.g. a Zelle confirmation number).
  askForReference: boolean("ask_for_reference").notNull().default(true),
  referenceLabel: varchar("reference_label", { length: 80 }),
  active: boolean("active").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// ---------- Users (admin + customers + instructors) ----------
export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  email: varchar("email", { length: 255 }).notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  name: varchar("name", { length: 160 }).notNull(),
  phone: varchar("phone", { length: 40 }),
  role: varchar("role", { length: 16 }).notNull().default("customer"), // "admin" | "customer" | "instructor"
  // Required for customers (waiver/age checks); not applicable to staff.
  dob: date("dob"),
  instagram: varchar("instagram", { length: 60 }),
  // Free-text note on which day(s)/times this customer generally prefers —
  // admin-entered and editable, not tied to any one purchase, so it doesn't
  // go stale the way a checkout-time snapshot would once dates get edited.
  preferredDays: varchar("preferred_days", { length: 200 }),
  notes: text("notes"),
  // Banked "makeup class" credits — leftover credits swept in from a prior
  // package when a new one is bought. Never expire; drawn on only once a
  // membership's own per-cycle credits are exhausted.
  makeupCredits: integer("makeup_credits").notNull().default(0),
  // Classes an admin checked this customer into while they had no package
  // or no remaining credits. Repaid automatically out of the credits granted
  // by their next real purchase (see applyOwedCredits in lib/queries.ts).
  creditsOwed: integer("credits_owed").notNull().default(0),
  // Set when this customer registered through the ClassPass/Gympass link:
  // "classpass" | "gympass". They book through that platform (no package
  // here), and staff can check them in as a partner visit. Null otherwise.
  partnerPlatform: varchar("partner_platform", { length: 16 }),
  // Instructors only: their own pay per class held, in cents. Null = the
  // school's default (studioSettings.instructorRateCents).
  payRateCents: integer("pay_rate_cents"),
  // Family members: a child added by a parent from their own account. Set =
  // this customer has no login of their own (a placeholder @family.invalid
  // email, see lib/family.ts); the parent books, pays and signs for them,
  // and emails about them go to the parent.
  parentUserId: integer("parent_user_id").references((): AnyPgColumn => users.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// ---------- Locations ----------
export const locations = pgTable("locations", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 160 }).notNull(),
  address: text("address"),
  active: boolean("active").notNull().default(true),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  // How many active members this studio takes — the public website's
  // "spots remaining" is this minus its current active members (see
  // lib/studioSpots.ts). Null = not shown on the website.
  registrationCap: integer("registration_cap"),
});

// ---------- Class types (e.g., Bollywood Zumba, Strength) ----------
export const classTypes = pgTable("class_types", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 160 }).notNull(),
  description: text("description"),
  color: varchar("color", { length: 16 }).notNull().default("#C2185B"),
});

// ---------- Class sessions (calendar entries) ----------
export const classSessions = pgTable(
  "class_sessions",
  {
    id: serial("id").primaryKey(),
    classTypeId: integer("class_type_id")
      .notNull()
      .references(() => classTypes.id, { onDelete: "cascade" }),
    locationId: integer("location_id")
      .notNull()
      .references(() => locations.id, { onDelete: "cascade" }),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    capacity: integer("capacity").notNull().default(20),
    // Free-text display label — doesn't require an instructor account.
    instructor: varchar("instructor", { length: 160 }),
    // The instructor account that can see this class in their portal. Null
    // means any instructor assigned to the studio can see it (default).
    assignedInstructorId: integer("assigned_instructor_id").references(() => users.id, {
      onDelete: "set null",
    }),
    canceled: boolean("canceled").notNull().default(false),
    // JSON array of booking ids auto-canceled (with credits refunded) by the
    // most recent cancelSession call — lets uncancelSession restore exactly
    // those bookings and reverse exactly those refunds, instead of just
    // reopening the slot with everyone's spot gone. Null once uncanceled, or
    // if this class has never been canceled.
    autoCanceledBookingIds: text("auto_canceled_booking_ids"),
    // Classes created together as a weekly series share this id, so they can
    // be edited or removed as a group. Null for one-off classes.
    seriesId: varchar("series_id", { length: 40 }),
  },
  (t) => ({ startsIdx: index("sessions_starts_idx").on(t.startsAt) })
);

// Extra instructors who can also see a class in their portal, on top of the
// one primary assignedInstructorId — e.g. a covering or shadowing
// instructor. Doesn't affect instructor pay, which is still attributed to
// the primary instructor only.
export const classSessionInstructors = pgTable(
  "class_session_instructors",
  {
    sessionId: integer("session_id")
      .notNull()
      .references(() => classSessions.id, { onDelete: "cascade" }),
    instructorId: integer("instructor_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },
  (t) => ({ pk: primaryKey({ columns: [t.sessionId, t.instructorId] }) })
);

// ---------- Packages / membership plans ----------
export const packages = pgTable("packages", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 160 }).notNull(),
  description: text("description"),
  priceCents: integer("price_cents").notNull(),
  // A single-class trial: bought for one specific class picked at checkout,
  // can be split with friends, closes once its class is attended, and earns
  // referral rewards. Whatever the school names it.
  isDropIn: boolean("is_drop_in").notNull().default(false),
  // credits = number of classes included; null = unlimited for the duration
  credits: integer("credits"),
  durationDays: integer("duration_days").notNull().default(30),
  active: boolean("active").notNull().default(true),
  // Autopay option: charge recurringPriceCents every billingWeeks, renewing
  // the same credits/duration. Null on either means no autopay option.
  recurringPriceCents: integer("recurring_price_cents"),
  billingWeeks: integer("billing_weeks"),
});

// Which locations a package grants access to. No rows = all locations.
export const packageLocations = pgTable(
  "package_locations",
  {
    packageId: integer("package_id")
      .notNull()
      .references(() => packages.id, { onDelete: "cascade" }),
    locationId: integer("location_id")
      .notNull()
      .references(() => locations.id, { onDelete: "cascade" }),
  },
  (t) => ({ pk: primaryKey({ columns: [t.packageId, t.locationId] }) })
);

// Which studios an instructor is assigned to.
export const instructorLocations = pgTable(
  "instructor_locations",
  {
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    locationId: integer("location_id")
      .notNull()
      .references(() => locations.id, { onDelete: "cascade" }),
  },
  (t) => ({ pk: primaryKey({ columns: [t.userId, t.locationId] }) })
);

// A customer's preferred studio(s), chosen at signup and editable after —
// a customer can pick more than one.
export const userLocations = pgTable(
  "user_locations",
  {
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    locationId: integer("location_id")
      .notNull()
      .references(() => locations.id, { onDelete: "cascade" }),
  },
  (t) => ({ pk: primaryKey({ columns: [t.userId, t.locationId] }) })
);

// ---------- Memberships (a customer's purchased package) ----------
export const memberships = pgTable("memberships", {
  id: serial("id").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  packageId: integer("package_id")
    .notNull()
    .references(() => packages.id),
  status: varchar("status", { length: 16 }).notNull().default("active"), // active | expired | pending | frozen
  creditsRemaining: integer("credits_remaining"), // null = unlimited
  startsAt: timestamp("starts_at", { withTimezone: true }).notNull().defaultNow(),
  endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
  // True when startsAt/endsAt were deliberately computed at checkout —
  // either an explicit start date, a chosen weekly attendance schedule, or
  // both (vs. the default "first booking" behavior) — tells the booking
  // flow to leave them alone instead of shifting to whatever day the first
  // class actually gets booked.
  startDateConfirmed: boolean("start_date_confirmed").notNull().default(false),
  // What the customer actually picked at checkout — JSON array of
  // {locationId, weekday} slots, and/or an explicit start date — kept
  // around for admins to see even after it's been folded into
  // startsAt/endsAt above. Null when nothing was picked (e.g. an
  // admin-created membership, or "soonest available" with no slots yet).
  requestedSlots: text("requested_slots"),
  requestedStartDate: date("requested_start_date"),
  // When the current freeze started (admin-only pause) — null if not frozen.
  // On resume, the frozen span is added back onto endsAt so the customer
  // doesn't lose paid-for time, then this is cleared.
  frozenAt: timestamp("frozen_at", { withTimezone: true }),
  // Checkout session id (one-time purchases) or invoice id (subscription
  // renewals) that created this row — kept unique so webhook retries can't
  // double-grant credits.
  stripeSessionId: varchar("stripe_session_id", { length: 255 }),
  stripeSubscriptionId: varchar("stripe_subscription_id", { length: 255 }),
  billingType: varchar("billing_type", { length: 16 }).notNull().default("one_time"), // one_time | recurring
  // What the customer was actually charged for the package itself (cents),
  // after any promo code and excluding the card processing fee. Null on
  // older rows and manual entries — those fall back to the list price.
  amountPaidCents: integer("amount_paid_cents"),
  // Set once an admin issues a $-off promo code converting this trial
  // (Drop-In) booking into credit toward a real package — null until then.
  trialCreditCode: varchar("trial_credit_code", { length: 50 }),
  // The exact amount (in cents) that code is worth, captured at issuance —
  // stored rather than recomputed later so it can't drift if the Drop-In's
  // price changes afterward.
  trialCreditAmountCents: integer("trial_credit_amount_cents"),
  // Set once the "expires in 7 days" / "expires today" emails go out, so the
  // daily cron never sends either one twice for the same membership.
  expiryReminderSentAt: timestamp("expiry_reminder_sent_at", { withTimezone: true }),
  expiredEmailSentAt: timestamp("expired_email_sent_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// ---------- Bookings ----------
export const bookings = pgTable(
  "bookings",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    sessionId: integer("session_id")
      .notNull()
      .references(() => classSessions.id, { onDelete: "cascade" }),
    membershipId: integer("membership_id").references(() => memberships.id, {
      onDelete: "set null",
    }),
    status: varchar("status", { length: 16 }).notNull().default("booked"), // booked | canceled
    // True when this booking's credit was drawn from the user's makeup
    // credit pool (membershipId's own credits were exhausted at booking
    // time) — determines where a cancellation refund goes.
    fromMakeupCredit: boolean("from_makeup_credit").notNull().default(false),
    // True when this booking was checked in by an admin with no package or
    // no remaining credits at all — added to the customer's creditsOwed
    // instead of deducting anything, so a cancellation refund restores it.
    fromOwedCredit: boolean("from_owed_credit").notNull().default(false),
    // A ClassPass/Gympass visit ("classpass" | "gympass"): checked in by
    // staff with no package (membershipId null) — paid through that
    // platform, so it never draws, refunds or owes any credit here.
    partnerPlatform: varchar("partner_platform", { length: 16 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({ uniq: index("bookings_user_session_idx").on(t.userId, t.sessionId) })
);

// ---------- Zelle payments (manual, off-platform payment method) ----------
// Where to send Zelle payments, editable by the admin. Single row.
export const zelleSettings = pgTable("zelle_settings", {
  id: serial("id").primaryKey(),
  recipient: varchar("recipient", { length: 200 }).notNull(),
  instructions: text("instructions"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// A customer's self-reported Zelle payment, pending admin verification
// against their actual bank activity before a membership is granted.
export const zellePayments = pgTable("zelle_payments", {
  id: serial("id").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  packageId: integer("package_id")
    .notNull()
    .references(() => packages.id),
  amountCents: integer("amount_cents").notNull(),
  // What the customer says they sent (cents) — checked by the admin, who
  // confirms the amount actually received on approval. Null on cash and
  // on requests from before this was asked.
  amountSentCents: integer("amount_sent_cents"),
  // Which manual method the customer chose; methodLabel is a snapshot so
  // history still reads right if the method is renamed or deleted. Null on
  // requests made before payment methods existed (those were Zelle).
  paymentMethodId: integer("payment_method_id").references(() => paymentMethods.id, { onDelete: "set null" }),
  methodLabel: varchar("method_label", { length: 60 }),
  // The customer's reference for the payment (e.g. Zelle confirmation number).
  confirmationNumber: varchar("confirmation_number", { length: 100 }),
  status: varchar("status", { length: 16 }).notNull().default("pending"), // pending | approved | rejected
  membershipId: integer("membership_id").references(() => memberships.id, {
    onDelete: "set null",
  }),
  // The customer's chosen weekly attendance slots — JSON array of
  // {locationId, weekday}, possibly spanning two studios — and the start
  // date they picked (if any). Applied to the real membership window once
  // an admin approves this request.
  requestedSlots: text("requested_slots"),
  requestedStartDate: date("requested_start_date"),
  // Drop-In only: the class the customer picked at checkout. Its seat is
  // held (counted against capacity) while this request is pending, and it
  // becomes a real booking when an admin approves.
  sessionId: integer("session_id").references(() => classSessions.id, { onDelete: "set null" }),
  // Drop-In only: the existing customer who referred this buyer (confirmed
  // at checkout by name + last 4 phone digits). Becomes a pending referral
  // when an admin approves the payment.
  referrerUserId: integer("referrer_user_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
});

// ---------- Signup rate limiting ----------
// One row per signup attempt (successful or blocked), keyed by IP — lets
// signupAction cap how many accounts one IP can create in a short window,
// without needing an external rate-limit service.
export const signupAttempts = pgTable("signup_attempts", {
  id: serial("id").primaryKey(),
  ip: varchar("ip", { length: 64 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// ---------- Password reset tokens (forgot-password email flow) ----------
export const passwordResetTokens = pgTable("password_reset_tokens", {
  id: serial("id").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  token: varchar("token", { length: 64 }).notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// ---------- Customer reviews ----------
// One per customer (editable). Shown on the public website when they allow
// it, whatever the rating; staff can hide one only for its content
// (offensive, personal details, not about the studio), with a reason.
export const reviews = pgTable("reviews", {
  id: serial("id").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: "cascade" }),
  rating: integer("rating").notNull(), // 1–5
  body: text("body").notNull(), // "What do you love about class?"
  energy: text("energy"), // "How's the class energy?"
  instructor: text("instructor"), // "What do you think of your instructor?"
  displayName: varchar("display_name", { length: 80 }).notNull(), // e.g. "Priya S."
  allowOnWebsite: boolean("allow_on_website").notNull().default(true),
  hidden: boolean("hidden").notNull().default(false),
  hiddenReason: varchar("hidden_reason", { length: 200 }),
  // Which "post it there too" buttons they tapped: google, facebook, yelp, instagram.
  sharedTo: text("shared_to").array().notNull().default([]),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const reviewsRelations = relations(reviews, ({ one }) => ({
  user: one(users, { fields: [reviews.userId], references: [users.id] }),
}));

// ---------- Waiver template + signatures ----------
export const waiverTemplate = pgTable("waiver_template", {
  id: serial("id").primaryKey(),
  // "adult" — signed by the member; "minor" — signed by a parent/guardian
  // for a member under 18. One row per kind; its version goes up on each save.
  kind: varchar("kind", { length: 16 }).notNull().default("adult"),
  title: varchar("title", { length: 200 }).notNull(),
  body: text("body").notNull(),
  version: integer("version").notNull().default(1),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const waiverSignatures = pgTable("waiver_signatures", {
  id: serial("id").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  // For a minor's waiver this is the parent/guardian's typed name.
  signedName: varchar("signed_name", { length: 200 }).notNull(),
  version: integer("version").notNull(),
  kind: varchar("kind", { length: 16 }).notNull().default("adult"), // adult | minor
  guardianRelationship: varchar("guardian_relationship", { length: 60 }),
  signedAt: timestamp("signed_at", { withTimezone: true }).notNull().defaultNow(),
});

// ---------- Instructor pay (paid/due tracking per instructor per month) ----------
// The actual class list and $ owed are always computed live from
// class_sessions.assignedInstructorId — this table only remembers whether
// admin has marked a given instructor's month as paid.
export const instructorPayouts = pgTable(
  "instructor_payouts",
  {
    id: serial("id").primaryKey(),
    instructorId: integer("instructor_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    month: varchar("month", { length: 7 }).notNull(), // "yyyy-mm"
    status: varchar("status", { length: 16 }).notNull().default("due"), // due | paid
    comments: text("comments"),
    paidAt: timestamp("paid_at", { withTimezone: true }),
  },
  (t) => ({ uniq: uniqueIndex("instructor_payouts_instructor_month_idx").on(t.instructorId, t.month) })
);

// ---------- Location finances (revenue vs. expenses, per studio) ----------
// Manually-entered non-instructor costs (studio rent, advertising, etc.) —
// instructor pay is intentionally excluded here since it's already computed
// live from class_sessions in the Instructor Pay report; this table would
// just double-count it.
export const locationExpenses = pgTable("location_expenses", {
  id: serial("id").primaryKey(),
  locationId: integer("location_id")
    .notNull()
    .references(() => locations.id, { onDelete: "cascade" }),
  date: date("date").notNull(),
  category: varchar("category", { length: 40 }).notNull(),
  amountCents: integer("amount_cents").notNull(),
  comment: text("comment"),
  // Optional: when the classes this bill pays for start (e.g. rent paid in
  // December for February classes). If that's in a later year than the
  // payment date, Finances counts the expense in that year.
  classesStart: date("classes_start"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// Manually-entered revenue that doesn't flow through a Stripe/Zelle
// membership purchase — historical registration-sheet backfill, plus
// ongoing entries like cash payments or ClassPass/Wellhub payouts.
export const locationRevenueHistory = pgTable("location_revenue_history", {
  id: serial("id").primaryKey(),
  locationId: integer("location_id")
    .notNull()
    .references(() => locations.id, { onDelete: "cascade" }),
  date: date("date").notNull(),
  customerName: varchar("customer_name", { length: 200 }),
  amountCents: integer("amount_cents").notNull(),
  comment: text("comment"),
  // Paid in an earlier year for classes taken in this one (e.g. a 2025
  // package's leftover classes). Listed on Finances but not counted as this
  // year's income.
  isCarryOver: boolean("is_carry_over").notNull().default(false),
});

// ---------- Referrals ----------
// A new customer named an existing one as their referrer when buying a
// Drop-In (confirmed by name + the referrer's last 4 phone digits). The
// referrer earns a free class on their package, with its expiry moved to
// their next class date, once the referred person actually attends their
// Drop-In class — checked by the daily cron (lib/referrals.ts). Each person can
// be referred only once (unique referredUserId).
export const referrals = pgTable(
  "referrals",
  {
    id: serial("id").primaryKey(),
    referrerUserId: integer("referrer_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    referredUserId: integer("referred_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // The referred person's Drop-In whose attended class triggers the reward.
    membershipId: integer("membership_id").references(() => memberships.id, { onDelete: "set null" }),
    status: varchar("status", { length: 16 }).notNull().default("pending"), // pending | rewarded | void
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  },
  (t) => ({ referredUniq: uniqueIndex("referrals_referred_user_idx").on(t.referredUserId) })
);

// ---------- Drop-In friend invites ----------
// When a customer buys more than one Drop-In credit and splits some with
// friends, each friend gets emailed one of these instead of a credit
// landing directly on the buyer's account — a friend needs their own login
// to book, so their account (and Drop-In membership) isn't created until
// they complete this invite (waiver included).
export const dropInInvites = pgTable("drop_in_invites", {
  id: serial("id").primaryKey(),
  token: varchar("token", { length: 64 }).notNull().unique(),
  inviterUserId: integer("inviter_user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  packageId: integer("package_id")
    .notNull()
    .references(() => packages.id),
  friendName: varchar("friend_name", { length: 160 }).notNull(),
  friendPhone: varchar("friend_phone", { length: 40 }).notNull(),
  friendEmail: varchar("friend_email", { length: 255 }).notNull(),
  status: varchar("status", { length: 16 }).notNull().default("pending"), // pending | completed
  // The class the buyer picked for the whole group — the friend's seat is
  // held while this invite is pending and booked when they accept.
  sessionId: integer("session_id").references(() => classSessions.id, { onDelete: "set null" }),
  acceptedUserId: integer("accepted_user_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  completedAt: timestamp("completed_at", { withTimezone: true }),
});

// ---------- Promo codes (restrictions layer on top of Stripe coupons) ----------
// Stripe still owns the actual discount mechanics (coupon + promotion
// code); this table tracks which one and lets checkout enforce
// restrictions Stripe has no concept of (packages, customers, locations
// are all app-specific). No rows in a given restriction table = that
// dimension is unrestricted, same convention as package_locations.
export const promoCodes = pgTable("promo_codes", {
  id: serial("id").primaryKey(),
  code: varchar("code", { length: 50 }).notNull().unique(),
  stripeCouponId: varchar("stripe_coupon_id", { length: 255 }).notNull(),
  stripePromotionCodeId: varchar("stripe_promotion_code_id", { length: 255 }).notNull(),
  // How many times ONE customer may redeem this code — separate from
  // Stripe's own max_redemptions, which is a total pool shared across
  // everyone. Null = no per-customer limit.
  maxUsesPerCustomer: integer("max_uses_per_customer"),
  // Optional class-date window (inclusive, studio-time calendar dates):
  // a Drop-In bought with this code can only be used for one class taking
  // place in this window, e.g. a "trial week" code. Both null = no window.
  classWindowStart: date("class_window_start"),
  classWindowEnd: date("class_window_end"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// One row per successful checkout that applied a promo code — only the
// initial redemption, not each autopay renewal invoice — so per-customer
// usage can be enforced (Stripe has no concept of this).
export const promoCodeRedemptions = pgTable("promo_code_redemptions", {
  id: serial("id").primaryKey(),
  promoCodeId: integer("promo_code_id")
    .notNull()
    .references(() => promoCodes.id, { onDelete: "cascade" }),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  membershipId: integer("membership_id").references(() => memberships.id, {
    onDelete: "set null",
  }),
  redeemedAt: timestamp("redeemed_at", { withTimezone: true }).notNull().defaultNow(),
});

export const promoCodePackages = pgTable(
  "promo_code_packages",
  {
    promoCodeId: integer("promo_code_id")
      .notNull()
      .references(() => promoCodes.id, { onDelete: "cascade" }),
    packageId: integer("package_id")
      .notNull()
      .references(() => packages.id, { onDelete: "cascade" }),
  },
  (t) => ({ pk: primaryKey({ columns: [t.promoCodeId, t.packageId] }) })
);

export const promoCodeCustomers = pgTable(
  "promo_code_customers",
  {
    promoCodeId: integer("promo_code_id")
      .notNull()
      .references(() => promoCodes.id, { onDelete: "cascade" }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },
  (t) => ({ pk: primaryKey({ columns: [t.promoCodeId, t.userId] }) })
);

export const promoCodeLocations = pgTable(
  "promo_code_locations",
  {
    promoCodeId: integer("promo_code_id")
      .notNull()
      .references(() => promoCodes.id, { onDelete: "cascade" }),
    locationId: integer("location_id")
      .notNull()
      .references(() => locations.id, { onDelete: "cascade" }),
  },
  (t) => ({ pk: primaryKey({ columns: [t.promoCodeId, t.locationId] }) })
);

// ---------- Logging (audit trail + error visibility) ----------
// One row per admin action that changes real state — who did what, to what,
// and when. Kept separate from errorLogs so the two can be reviewed
// independently (one's "what happened", the other's "what went wrong").
// actorId goes null (not cascade-deleted) if the admin's account is later
// removed, so the historical record survives — actorName is denormalized
// for the same reason.
export const auditLogs = pgTable("audit_logs", {
  id: serial("id").primaryKey(),
  actorId: integer("actor_id").references(() => users.id, { onDelete: "set null" }),
  actorName: varchar("actor_name", { length: 160 }).notNull(),
  action: varchar("action", { length: 80 }).notNull(), // e.g. "update_membership"
  targetType: varchar("target_type", { length: 40 }), // e.g. "membership", "customer"
  targetId: integer("target_id"),
  details: text("details"), // freeform JSON-stringified context
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// One row per caught-but-otherwise-silent failure (a Stripe call that threw
// inside a try/catch, a webhook step that failed) — the exact class of bug
// that let a broken trial-credit code go unnoticed. Rotated out after 3
// months by the log-rotation cron, same as auditLogs.
export const errorLogs = pgTable("error_logs", {
  id: serial("id").primaryKey(),
  source: varchar("source", { length: 80 }).notNull(), // e.g. "issue_trial_credit"
  message: text("message").notNull(),
  context: text("context"), // freeform JSON-stringified context
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// ---------- Relations ----------
export const usersRelations = relations(users, ({ one, many }) => ({
  memberships: many(memberships),
  bookings: many(bookings),
  signatures: many(waiverSignatures),
  instructorLocations: many(instructorLocations),
  locations: many(userLocations),
  zellePayments: many(zellePayments),
  payouts: many(instructorPayouts),
  promoRedemptions: many(promoCodeRedemptions),
}));

export const instructorPayoutsRelations = relations(instructorPayouts, ({ one }) => ({
  instructor: one(users, { fields: [instructorPayouts.instructorId], references: [users.id] }),
}));

export const locationExpensesRelations = relations(locationExpenses, ({ one }) => ({
  location: one(locations, { fields: [locationExpenses.locationId], references: [locations.id] }),
}));

export const locationRevenueHistoryRelations = relations(locationRevenueHistory, ({ one }) => ({
  location: one(locations, { fields: [locationRevenueHistory.locationId], references: [locations.id] }),
}));

export const referralsRelations = relations(referrals, ({ one }) => ({
  referrer: one(users, { fields: [referrals.referrerUserId], references: [users.id], relationName: "referrer" }),
  referred: one(users, { fields: [referrals.referredUserId], references: [users.id], relationName: "referred" }),
  membership: one(memberships, { fields: [referrals.membershipId], references: [memberships.id] }),
}));

export const dropInInvitesRelations = relations(dropInInvites, ({ one }) => ({
  inviter: one(users, { fields: [dropInInvites.inviterUserId], references: [users.id] }),
  package: one(packages, { fields: [dropInInvites.packageId], references: [packages.id] }),
  session: one(classSessions, { fields: [dropInInvites.sessionId], references: [classSessions.id] }),
}));

export const promoCodesRelations = relations(promoCodes, ({ many }) => ({
  packages: many(promoCodePackages),
  customers: many(promoCodeCustomers),
  locations: many(promoCodeLocations),
  redemptions: many(promoCodeRedemptions),
}));

export const promoCodeRedemptionsRelations = relations(promoCodeRedemptions, ({ one }) => ({
  promoCode: one(promoCodes, {
    fields: [promoCodeRedemptions.promoCodeId],
    references: [promoCodes.id],
  }),
  user: one(users, { fields: [promoCodeRedemptions.userId], references: [users.id] }),
}));

export const promoCodePackagesRelations = relations(promoCodePackages, ({ one }) => ({
  promoCode: one(promoCodes, { fields: [promoCodePackages.promoCodeId], references: [promoCodes.id] }),
  package: one(packages, { fields: [promoCodePackages.packageId], references: [packages.id] }),
}));

export const promoCodeCustomersRelations = relations(promoCodeCustomers, ({ one }) => ({
  promoCode: one(promoCodes, { fields: [promoCodeCustomers.promoCodeId], references: [promoCodes.id] }),
  user: one(users, { fields: [promoCodeCustomers.userId], references: [users.id] }),
}));

export const promoCodeLocationsRelations = relations(promoCodeLocations, ({ one }) => ({
  promoCode: one(promoCodes, { fields: [promoCodeLocations.promoCodeId], references: [promoCodes.id] }),
  location: one(locations, { fields: [promoCodeLocations.locationId], references: [locations.id] }),
}));

export const zellePaymentsRelations = relations(zellePayments, ({ one }) => ({
  method: one(paymentMethods, { fields: [zellePayments.paymentMethodId], references: [paymentMethods.id] }),
  user: one(users, { fields: [zellePayments.userId], references: [users.id] }),
  package: one(packages, { fields: [zellePayments.packageId], references: [packages.id] }),
  membership: one(memberships, {
    fields: [zellePayments.membershipId],
    references: [memberships.id],
  }),
  session: one(classSessions, { fields: [zellePayments.sessionId], references: [classSessions.id] }),
}));

export const instructorLocationsRelations = relations(instructorLocations, ({ one }) => ({
  user: one(users, { fields: [instructorLocations.userId], references: [users.id] }),
  location: one(locations, {
    fields: [instructorLocations.locationId],
    references: [locations.id],
  }),
}));

export const userLocationsRelations = relations(userLocations, ({ one }) => ({
  user: one(users, { fields: [userLocations.userId], references: [users.id] }),
  location: one(locations, {
    fields: [userLocations.locationId],
    references: [locations.id],
  }),
}));

export const classSessionsRelations = relations(classSessions, ({ one, many }) => ({
  classType: one(classTypes, {
    fields: [classSessions.classTypeId],
    references: [classTypes.id],
  }),
  location: one(locations, {
    fields: [classSessions.locationId],
    references: [locations.id],
  }),
  assignedInstructor: one(users, {
    fields: [classSessions.assignedInstructorId],
    references: [users.id],
  }),
  bookings: many(bookings),
  coInstructors: many(classSessionInstructors),
}));

export const classSessionInstructorsRelations = relations(classSessionInstructors, ({ one }) => ({
  session: one(classSessions, {
    fields: [classSessionInstructors.sessionId],
    references: [classSessions.id],
  }),
  instructor: one(users, {
    fields: [classSessionInstructors.instructorId],
    references: [users.id],
  }),
}));

export const packagesRelations = relations(packages, ({ many }) => ({
  locations: many(packageLocations),
  memberships: many(memberships),
}));

export const packageLocationsRelations = relations(packageLocations, ({ one }) => ({
  package: one(packages, {
    fields: [packageLocations.packageId],
    references: [packages.id],
  }),
  location: one(locations, {
    fields: [packageLocations.locationId],
    references: [locations.id],
  }),
}));

export const membershipsRelations = relations(memberships, ({ one }) => ({
  user: one(users, { fields: [memberships.userId], references: [users.id] }),
  package: one(packages, {
    fields: [memberships.packageId],
    references: [packages.id],
  }),
}));

export const bookingsRelations = relations(bookings, ({ one }) => ({
  user: one(users, { fields: [bookings.userId], references: [users.id] }),
  session: one(classSessions, {
    fields: [bookings.sessionId],
    references: [classSessions.id],
  }),
  membership: one(memberships, {
    fields: [bookings.membershipId],
    references: [memberships.id],
  }),
}));

export const waiverSignaturesRelations = relations(waiverSignatures, ({ one }) => ({
  user: one(users, { fields: [waiverSignatures.userId], references: [users.id] }),
}));

export const passwordResetTokensRelations = relations(passwordResetTokens, ({ one }) => ({
  user: one(users, { fields: [passwordResetTokens.userId], references: [users.id] }),
}));

export type StudioSettings = typeof studioSettings.$inferSelect;
export type PaymentMethod = typeof paymentMethods.$inferSelect;
export type User = typeof users.$inferSelect;
export type ClassSession = typeof classSessions.$inferSelect;
export type Package = typeof packages.$inferSelect;
export type Membership = typeof memberships.$inferSelect;
