"use client";

import { useFormState } from "react-dom";
import { signWaiverAction } from "@/app/actions/auth";
import { SubmitButton } from "./SubmitButton";
import WaiverSignBlock from "./WaiverSignBlock";

// Deliberately no close button and no backdrop-click-to-dismiss — signing
// is required before the rest of the portal is usable.
export default function WaiverGateModal({
  waiverTitle,
  waiverBody,
  minor = false,
}: {
  waiverTitle: string;
  waiverBody: string;
  minor?: boolean;
}) {
  const [state, action] = useFormState(signWaiverAction, null as { error?: string } | null);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-4">
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-6 shadow-card">
        <h2 className="mb-1 text-lg font-700">One more thing before you continue</h2>
        <p className="mb-4 text-sm text-ink/50">
          {minor ? "A parent or guardian needs to review and sign our waiver for this account." : "Please review and sign our liability waiver to keep using your account."}
        </p>
        <form action={action} className="space-y-4">
          <WaiverSignBlock waiver={{ title: waiverTitle, body: waiverBody }} minor={minor} autoFocus />

          {state?.error ? (
            <p className="rounded-lg bg-magenta/10 px-3 py-2 text-sm text-magenta-deep">{state.error}</p>
          ) : null}

          <SubmitButton className="w-full" pendingText="Signing…">
            Sign &amp; continue
          </SubmitButton>
        </form>
      </div>
    </div>
  );
}
