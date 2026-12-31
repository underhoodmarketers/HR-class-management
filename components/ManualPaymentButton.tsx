"use client";

import { useState } from "react";
import { requestManualPayment } from "@/app/actions/zelle";
import { SubmitButton } from "./SubmitButton";
import SchedulePicker from "@/components/SchedulePicker";
import DropInLocationPicker from "@/components/DropInLocationPicker";
import DropInClassPicker from "@/components/DropInClassPicker";
import ReferralField, { type ConfirmedReferral } from "@/components/ReferralField";
import { formatMoney } from "@/lib/utils";

type Slot = { locationId: number; weekday: number };

/** What the customer needs to know about one manual payment method. */
export type ManualMethod = {
  id: number;
  kind: string;
  label: string;
  recipient: string | null;
  instructions: string | null;
  askForReference: boolean;
  referenceLabel: string | null;
};

/**
 * "Pay with Zelle / Venmo / cash…": the customer picks their class days (or
 * Drop-In class), sees where to send the money, optionally enters a
 * reference, and submits it for an admin to approve.
 */
export default function ManualPaymentButton({
  packageId,
  priceCents,
  method,
  className,
  isDropIn,
}: {
  packageId: number;
  priceCents: number;
  method: ManualMethod;
  className: string;
  isDropIn?: boolean;
}) {
  const { label, recipient, instructions } = method;
  const isCash = method.kind === "cash";
  const referenceLabel = method.referenceLabel || `${label} reference`;
  const [open, setOpen] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [sentConfirmed, setSentConfirmed] = useState(false);
  const askReference = method.askForReference || method.kind === "zelle";
  const [stage, setStage] = useState<"schedule" | "location" | "form">(isDropIn ? "location" : "schedule");
  const [dropInLocationId, setDropInLocationId] = useState<number | null>(null);
  const [dropInSessionId, setDropInSessionId] = useState<number | null>(null);
  const [referral, setReferral] = useState<ConfirmedReferral | null>(null);
  const [schedule, setSchedule] = useState<{ slots: Slot[]; startDate: string | null; complete: boolean }>({
    slots: [],
    startDate: null,
    complete: false,
  });

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setStage(isDropIn ? "location" : "schedule");
          setDropInLocationId(null);
          setDropInSessionId(null);
          setReferral(null);
          setSentConfirmed(false);
          setOpen(true);
        }}
        className={className}
      >
        Pay with {label}
      </button>

      {open ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4">
          <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl bg-white p-5 shadow-card">
            <div className="mb-3 flex items-center justify-between">
              <p className="font-600">Pay with {label}</p>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-full px-2 py-1 text-sm text-ink/40 hover:bg-ink/5"
                aria-label="Close"
              >
                ✕
              </button>
            </div>

            {stage === "schedule" ? (
              <div className="space-y-4">
                <SchedulePicker packageId={packageId} onChange={setSchedule} />
                <button
                  type="button"
                  onClick={() => setStage("form")}
                  disabled={!schedule.complete}
                  className="btn-primary w-full disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Continue
                </button>
                {!schedule.complete ? (
                  <p className="text-center text-xs text-ink/40">Pick your class day(s) above to continue.</p>
                ) : null}
              </div>
            ) : stage === "location" ? (
              <div className="space-y-4">
                <DropInLocationPicker packageId={packageId} onChange={setDropInLocationId} />
                <DropInClassPicker
                  locationId={dropInLocationId}
                  value={dropInSessionId}
                  onChange={setDropInSessionId}
                  note={`Your spot is saved while we confirm your ${label} payment, then you're booked in.`}
                />
                <ReferralField value={referral} onChange={setReferral} />
                <button
                  type="button"
                  onClick={() => setStage("form")}
                  disabled={!dropInSessionId}
                  className="btn-primary w-full disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Continue
                </button>
                {!dropInSessionId ? (
                  <p className="text-center text-xs text-ink/40">Pick your date and class above to continue.</p>
                ) : null}
              </div>
            ) : (
              <>
                {!isCash ? (
                  <div className="mb-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
                    <p className="font-600">Send the payment first</p>
                    <p className="mt-0.5">
                      Please open your bank app and {label} the amount below <span className="font-600">before</span>{" "}
                      continuing. You&apos;ll need the confirmation number from your bank to finish.
                    </p>
                  </div>
                ) : null}
                <div className="mb-4 rounded-xl bg-blush/40 p-4 text-sm">
                  {isCash ? (
                    <p>
                      Bring <span className="font-700">{formatMoney(priceCents)}</span> to your class
                      {recipient ? <> ({recipient})</> : null}.
                    </p>
                  ) : recipient ? (
                    <>
                      <p>
                        Send <span className="font-700">{formatMoney(priceCents)}</span> with {label} to:
                      </p>
                      <p className="mt-1 whitespace-pre-line font-600 text-magenta-deep">{recipient}</p>
                    </>
                  ) : (
                    <p>
                      Pay <span className="font-700">{formatMoney(priceCents)}</span> with {label}.
                    </p>
                  )}
                  {instructions ? <p className="mt-2 whitespace-pre-line text-ink/60">{instructions}</p> : null}
                </div>

                <form action={requestManualPayment} className="space-y-3">
                  <input type="hidden" name="packageId" value={packageId} />
                  <input type="hidden" name="paymentMethodId" value={method.id} />
                  {schedule.slots.length > 0 ? (
                    <input type="hidden" name="slots" value={JSON.stringify(schedule.slots)} />
                  ) : null}
                  {schedule.startDate ? (
                    <input type="hidden" name="startDate" value={schedule.startDate} />
                  ) : null}
                  {isDropIn && dropInSessionId ? (
                    <input type="hidden" name="sessionId" value={dropInSessionId} />
                  ) : null}
                  {isDropIn && referral ? (
                    <>
                      <input type="hidden" name="referralName" value={referral.name} />
                      <input type="hidden" name="referralLast4" value={referral.last4} />
                    </>
                  ) : null}
                  {!isCash ? (
                    <>
                      <label className="flex items-start gap-2 rounded-xl border border-ink/10 p-3 text-sm">
                        <input
                          type="checkbox"
                          name="sentConfirmed"
                          value="yes"
                          checked={sentConfirmed}
                          onChange={(e) => setSentConfirmed(e.target.checked)}
                          className="mt-0.5 h-4 w-4 accent-magenta"
                          required
                        />
                        <span>
                          Yes, I sent the money with {label}
                          {recipient ? (
                            <>
                              {" "}to <span className="font-600">{recipient.split("\n")[0]}</span>
                            </>
                          ) : null}
                          .
                        </span>
                      </label>
                      <div>
                        <label className="label">How much did you send?</label>
                        <div className="relative">
                          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink/40">$</span>
                          <input
                            name="amountSent"
                            inputMode="decimal"
                            placeholder={(priceCents / 100).toFixed(2)}
                            pattern="\$?\s*[0-9]+([.,][0-9]{1,2})?"
                            title="The amount you sent, e.g. 59.00"
                            className="input pl-7"
                            required
                          />
                        </div>
                      </div>
                    </>
                  ) : null}
                  {askReference ? (
                  <div>
                    <div className="relative mb-1.5 flex items-center gap-1.5">
                      <label className="label mb-0">
                        {method.kind === "zelle" && !method.referenceLabel ? "Zelle confirmation number" : referenceLabel}
                      </label>
                      {method.kind === "zelle" ? (
                      <button
                        type="button"
                        onClick={() => setShowHelp((v) => !v)}
                        className="flex h-5 w-5 items-center justify-center rounded-full border border-magenta bg-white text-xs font-bold text-magenta shadow-sm transition hover:bg-magenta hover:text-white"
                        aria-label="Where do I find this?"
                      >
                        ?
                      </button>
                      ) : null}

                      {method.kind === "zelle" && showHelp ? (
                        <div className="absolute left-0 top-full z-20 mt-2 w-72 max-w-[80vw] rounded-xl border border-ink/10 bg-white p-3 text-xs text-ink/60 shadow-card">
                          <div className="mb-1.5 flex items-start justify-between gap-2">
                            <p>
                              Open your banking app, tap{" "}
                              <span className="font-600 text-ink/80">&quot;See all transactions,&quot;</span>{" "}
                              find your Zelle payment to us, and copy the number shown next to the
                              recipient name.
                            </p>
                            <button
                              type="button"
                              onClick={() => setShowHelp(false)}
                              className="shrink-0 rounded-full px-1.5 py-0.5 text-ink/40 hover:bg-ink/5"
                              aria-label="Close"
                            >
                              ✕
                            </button>
                          </div>
                          <img
                            src="/zelle-confirmation-example.png"
                            alt="Example bank transaction showing the Zelle confirmation number circled"
                            className="w-full rounded-lg border border-ink/10"
                          />
                        </div>
                      ) : null}
                    </div>
                    <input
                      name="confirmationNumber"
                      className="input"
                      placeholder={method.kind === "zelle" ? "e.g. 30284130028" : undefined}
                      required
                    />
                  </div>
                  ) : null}
                  <p className="text-xs text-ink/40">
                    {isCash
                      ? "We'll activate your membership once you've paid at the studio."
                      : "We'll check this payment and activate your membership once it's confirmed."}
                  </p>
                  <SubmitButton
                    className="btn-primary w-full disabled:cursor-not-allowed disabled:opacity-40"
                    disabled={!isCash && !sentConfirmed}
                  >
                    {isCash ? "Reserve and pay at class" : "Submit for review"}
                  </SubmitButton>
                </form>
              </>
            )}
          </div>
        </div>
      ) : null}
    </>
  );
}
