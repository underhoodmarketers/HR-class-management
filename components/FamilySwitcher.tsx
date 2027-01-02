"use client";

import { useRef } from "react";
import { usePathname } from "next/navigation";
import { switchFamilyMember } from "@/app/actions/family";

/** "Booking for: Me / Aarav / Diya" — everything in the portal follows this choice. */
export default function FamilySwitcher({
  me,
  members,
  currentId,
}: {
  me: string;
  members: { id: number; name: string }[];
  currentId: number | null;
}) {
  const form = useRef<HTMLFormElement>(null);
  const pathname = usePathname();
  return (
    <form ref={form} action={switchFamilyMember} className="flex items-center gap-2">
      <input type="hidden" name="back" value={pathname} />
      <label htmlFor="family-member" className="text-xs font-semibold uppercase tracking-wide text-ink/50">
        Booking for
      </label>
      <select
        id="family-member"
        name="memberId"
        defaultValue={currentId ? String(currentId) : "me"}
        onChange={() => form.current?.requestSubmit()}
        className="rounded-full border border-magenta/20 bg-white px-3 py-1.5 text-sm font-semibold text-magenta-deep"
      >
        <option value="me">{me} (me)</option>
        {members.map((m) => (
          <option key={m.id} value={m.id}>{m.name}</option>
        ))}
      </select>
    </form>
  );
}
