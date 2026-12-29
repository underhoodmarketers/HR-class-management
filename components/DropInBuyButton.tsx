"use client";

import { useCallback, useState } from "react";
import { loadStripe } from "@stripe/stripe-js";
import {
  EmbeddedCheckoutProvider,
  EmbeddedCheckout,
} from "@stripe/react-stripe-js";
import { createEmbeddedCheckout, validatePromoCode, type FriendInvite } from "@/app/actions/checkout";
import DropInLocationPicker from "@/components/DropInLocationPicker";
import DropInClassPicker from "@/components/DropInClassPicker";
import ReferralField, { type ConfirmedReferral } from "@/components/ReferralField";
import { validateFriendGroup, hasFriendErrors, type FriendFieldErrors } from "@/lib/friendInvite";

const stripePromise = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY
  ? loadStripe(process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY)
  : null;

// Keep in sync with MAX_DROP_IN_QUANTITY in app/actions/checkout.ts, which
// is the actual server-side enforced cap.
const MAX_QUANTITY = 6;

const emptyFriend: FriendInvite = { name: "", phone: "", email: "" };

export default function DropInBuyButton({
  packageId,
  label,
  className,
}: {
  packageId: number;
  label: string;
  className: string;
}) {
  const [open, setOpen] = useState(false);
  const [stage, setStage] = useState<"details" | "promo" | "checkout">("details");
  const [error, setError] = useState<string | null>(null);
  const [detailsError, setDetailsError] = useState<string | null>(null);

  const [locationId, setLocationId] = useState<number | null>(null);
  const [sessionId, setSessionId] = useState<number | null>(null);
  const [referral, setReferral] = useState<ConfirmedReferral | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [splitChoice, setSplitChoice] = useState<"self" | "friends" | null>(null);
  const [friends, setFriends] = useState<FriendInvite[]>([]);
  const [friendErrors, setFriendErrors] = useState<FriendFieldErrors[]>([]);

  const [showPromoInput, setShowPromoInput] = useState(false);
  const [promoInput, setPromoInput] = useState("");
  const [promoStatus, setPromoStatus] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [checkingPromo, setCheckingPromo] = useState(false);
  const [appliedCode, setAppliedCode] = useState<string | null>(null);

  const friendSlots = Math.max(quantity - 1, 0);
  // Everyone in the purchase goes to the same class, so it needs a spot for
  // the buyer plus each invited friend ("just me" uses 1 now, rest later).
  const seatsNeeded = splitChoice === "friends" ? 1 + friendSlots : 1;

  const resizeFriends = (slots: number) => {
    setFriends((prev) => {
      const next = prev.slice(0, slots);
      while (next.length < slots) next.push({ ...emptyFriend });
      return next;
    });
  };

  const handleQuantityChange = (n: number) => {
    setQuantity(n);
    setDetailsError(null);
    if (n === 1) {
      setSplitChoice(null);
      setFriends([]);
    } else {
      resizeFriends(splitChoice === "friends" ? n - 1 : 0);
    }
  };

  const handleSplitChoice = (choice: "self" | "friends") => {
    setSplitChoice(choice);
    setDetailsError(null);
    resizeFriends(choice === "friends" ? friendSlots : 0);
  };

  const updateFriend = (i: number, field: keyof FriendInvite, value: string) => {
    setFriends((prev) => prev.map((f, idx) => (idx === i ? { ...f, [field]: value } : f)));
    // Clear that one field's message as soon as they start fixing it.
    setFriendErrors((prev) => prev.map((e, idx) => (idx === i ? { ...e, [field]: undefined } : e)));
  };

  const handleContinueFromDetails = () => {
    if (!sessionId) {
      setDetailsError("Pick the date and class you'd like to attend.");
      return;
    }
    if (quantity > 1 && !splitChoice) {
      setDetailsError("Let us know who these classes are for.");
      return;
    }
    if (splitChoice === "friends") {
      const errors = validateFriendGroup(friends);
      setFriendErrors(errors);
      if (hasFriendErrors(errors)) {
        setDetailsError("Check your friends' details below.");
        return;
      }
    }
    setDetailsError(null);
    setStage("promo");
  };

  const fetchClientSecret = useCallback(async () => {
    const result = await createEmbeddedCheckout(
      packageId,
      "one_time",
      appliedCode ?? undefined,
      quantity,
      splitChoice === "friends" ? friends : [],
      [],
      undefined,
      sessionId ?? undefined,
      referral ? { name: referral.name, last4: referral.last4 } : undefined
    );
    if ("error" in result) {
      setError(result.error);
      throw new Error(result.error);
    }
    return result.clientSecret;
  }, [packageId, appliedCode, quantity, splitChoice, friends, sessionId, referral]);

  const handleClick = () => {
    setError(null);
    setDetailsError(null);
    setStage("details");
    setLocationId(null);
    setSessionId(null);
    setReferral(null);
    setQuantity(1);
    setSplitChoice(null);
    setFriends([]);
    setFriendErrors([]);
    setShowPromoInput(false);
    setPromoInput("");
    setPromoStatus(null);
    setAppliedCode(null);
    setOpen(true);
  };

  const handleApplyPromo = async () => {
    if (!promoInput.trim()) return;
    setCheckingPromo(true);
    setPromoStatus(null);
    const result = await validatePromoCode(promoInput, packageId, sessionId ?? undefined);
    setCheckingPromo(false);
    if (result.ok) {
      setAppliedCode(promoInput.trim().toUpperCase());
      setPromoStatus({ tone: "ok", text: `Applied — ${result.label}` });
    } else {
      setAppliedCode(null);
      setPromoStatus({ tone: "error", text: result.error });
    }
  };

  if (!stripePromise) {
    return (
      <p className="text-xs text-ink/40">Payments aren&apos;t set up yet.</p>
    );
  }

  return (
    <>
      <button type="button" onClick={handleClick} className={className}>
        {label}
      </button>

      {open ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-4 shadow-card">
            <div className="mb-2 flex items-center justify-between">
              <p className="font-600">Checkout</p>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-full px-2 py-1 text-sm text-ink/40 hover:bg-ink/5"
                aria-label="Close"
              >
                ✕
              </button>
            </div>

            {error ? (
              <p className="mb-3 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-800">
                {error}
              </p>
            ) : stage === "details" ? (
              <div className="space-y-4 p-2">
                <DropInLocationPicker packageId={packageId} onChange={setLocationId} />
                <DropInClassPicker
                  locationId={locationId}
                  seatsNeeded={seatsNeeded}
                  value={sessionId}
                  onChange={(id) => {
                    setSessionId(id);
                    setDetailsError(null);
                  }}
                />
                <ReferralField value={referral} onChange={setReferral} />
                <div>
                  <label className="label">How many Drop-Ins?</label>
                  <select
                    value={quantity}
                    onChange={(e) => handleQuantityChange(Number(e.target.value))}
                    className="input"
                  >
                    {Array.from({ length: MAX_QUANTITY }, (_, i) => i + 1).map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </div>

                {quantity > 1 ? (
                  <div>
                    <label className="label">Who are these for?</label>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => handleSplitChoice("self")}
                        className={`flex-1 rounded-xl border px-3 py-2 text-sm font-600 ${
                          splitChoice === "self"
                            ? "border-magenta bg-blush text-magenta-deep"
                            : "border-ink/10 text-ink/60"
                        }`}
                      >
                        Just me
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSplitChoice("friends")}
                        className={`flex-1 rounded-xl border px-3 py-2 text-sm font-600 ${
                          splitChoice === "friends"
                            ? "border-magenta bg-blush text-magenta-deep"
                            : "border-ink/10 text-ink/60"
                        }`}
                      >
                        Me + friends
                      </button>
                    </div>
                  </div>
                ) : null}

                {splitChoice === "friends" ? (
                  <div className="space-y-3">
                    <p className="text-xs text-ink/50">
                      Everyone goes to the class you picked above. You&apos;re booked in when you pay;{" "}
                      {friendSlots === 1 ? "your friend gets" : `each of your ${friendSlots} friends gets`} an
                      email invite to set up their profile and sign the waiver, and{" "}
                      {friendSlots === 1 ? "their" : "each"} spot is saved until they accept.
                    </p>
                    {friends.map((f, i) => (
                      <div key={i} className="space-y-2 rounded-xl border border-ink/10 p-3">
                        <p className="text-xs font-700 uppercase tracking-wide text-ink/40">
                          Friend {i + 1}
                        </p>
                        {(
                          [
                            { field: "name", placeholder: "Full name", type: "text", autoComplete: "off", inputMode: undefined },
                            { field: "phone", placeholder: "Phone, e.g. (469) 555-0123", type: "tel", autoComplete: "off", inputMode: "tel" },
                            { field: "email", placeholder: "Email (we'll send their invite here)", type: "email", autoComplete: "off", inputMode: "email" },
                          ] as const
                        ).map(({ field, placeholder, type, autoComplete, inputMode }) => {
                          const message = friendErrors[i]?.[field];
                          return (
                            <div key={field}>
                              <input
                                value={f[field]}
                                onChange={(e) => updateFriend(i, field, e.target.value)}
                                placeholder={placeholder}
                                type={type}
                                inputMode={inputMode}
                                autoComplete={autoComplete}
                                aria-invalid={message ? true : undefined}
                                className={`input ${message ? "border-red-400 focus:border-red-500" : ""}`}
                              />
                              {message ? <p className="mt-1 text-xs text-red-600">{message}</p> : null}
                            </div>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                ) : null}

                {detailsError ? (
                  <p className="rounded-lg bg-magenta/10 px-3 py-2 text-sm text-magenta-deep">{detailsError}</p>
                ) : null}

                <button type="button" onClick={handleContinueFromDetails} className="btn-primary w-full">
                  Continue
                </button>
              </div>
            ) : stage === "promo" ? (
              <div className="space-y-4 p-2">
                <div>
                  {showPromoInput ? (
                    <>
                      <label className="label">Promo code</label>
                      <div className="flex gap-2">
                        <input
                          value={promoInput}
                          onChange={(e) => {
                            setPromoInput(e.target.value);
                            if (appliedCode) setAppliedCode(null);
                            setPromoStatus(null);
                          }}
                          placeholder="Enter code"
                          autoFocus
                          className="input flex-1"
                        />
                        <button
                          type="button"
                          onClick={handleApplyPromo}
                          disabled={checkingPromo || !promoInput.trim()}
                          className="btn-subtle whitespace-nowrap px-4"
                        >
                          {checkingPromo ? "Checking…" : "Apply"}
                        </button>
                      </div>
                      {promoStatus ? (
                        <p className={`mt-2 text-sm ${promoStatus.tone === "ok" ? "text-emerald-600" : "text-red-600"}`}>
                          {promoStatus.text}
                        </p>
                      ) : null}
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setShowPromoInput(true)}
                      className="text-sm font-semibold text-magenta hover:underline"
                    >
                      Have a promo code?
                    </button>
                  )}
                </div>
                <button type="button" onClick={() => setStage("checkout")} className="btn-primary w-full">
                  Continue to payment
                </button>
              </div>
            ) : (
              <EmbeddedCheckoutProvider
                stripe={stripePromise}
                options={{ fetchClientSecret }}
              >
                <EmbeddedCheckout />
              </EmbeddedCheckoutProvider>
            )}
          </div>
        </div>
      ) : null}
    </>
  );
}
