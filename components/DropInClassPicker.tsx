"use client";

import { useEffect, useState } from "react";
import { getDropInClasses } from "@/app/actions/checkout";
import { studioTz, localeCode } from "@/lib/utils";

type ClassOption = Awaited<ReturnType<typeof getDropInClasses>>[number];

const dayLabel = (iso: string) =>
  new Date(iso).toLocaleDateString(localeCode(), { timeZone: studioTz(), weekday: "short", month: "short", day: "numeric" });
const timeLabel = (iso: string) =>
  new Date(iso).toLocaleTimeString(localeCode(), { timeZone: studioTz(), hour: "numeric", minute: "2-digit" });

/**
 * The required "which class?" pick for a Drop-In: a Drop-In is bought for
 * one specific class at the chosen studio, which is booked as part of the
 * payment. Lists that studio's classes over the next 30 days that still
 * have enough spots for everyone in the purchase (seatsNeeded).
 */
export default function DropInClassPicker({
  locationId,
  seatsNeeded = 1,
  value,
  onChange,
  note = "You'll be booked into this class as soon as your payment goes through.",
}: {
  locationId: number | null;
  seatsNeeded?: number;
  value: number | null;
  onChange: (sessionId: number | null) => void;
  note?: string;
}) {
  const [options, setOptions] = useState<ClassOption[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    setOptions(null);
    onChange(null);
    if (!locationId) return;
    getDropInClasses(locationId).then((opts) => {
      if (!cancelled) setOptions(opts);
    });
    return () => {
      cancelled = true;
    };
    // Reload only when the studio changes; onChange is a fresh closure each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locationId]);

  // A class that no longer has room for the whole group drops out of the
  // list (and out of the selection) when the quantity goes up.
  const available = (options ?? []).filter((o) => o.seatsLeft >= seatsNeeded);
  useEffect(() => {
    if (value !== null && options && !available.some((o) => o.id === value)) onChange(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seatsNeeded, options]);

  if (!locationId) return null;
  if (options === null) return <p className="text-sm text-ink/40">Loading classes…</p>;
  if (available.length === 0) {
    return (
      <p className="rounded-lg bg-blush/40 px-3 py-2 text-sm text-ink/60">
        {options.length === 0
          ? "No open classes at this studio in the next 30 days — try another studio."
          : `No class at this studio has ${seatsNeeded} spots left in the next 30 days — try another studio or buy fewer.`}
      </p>
    );
  }

  const byDay = new Map<string, ClassOption[]>();
  for (const o of available) {
    const key = dayLabel(o.startsAt);
    byDay.set(key, [...(byDay.get(key) ?? []), o]);
  }

  return (
    <div>
      <label className="label">Date &amp; class</label>
      <select
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}
        className="input"
        required
      >
        <option value="" disabled>
          Pick your class…
        </option>
        {[...byDay.entries()].map(([day, classes]) => (
          <optgroup key={day} label={day}>
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                {day} · {timeLabel(c.startsAt)} — {c.classTypeName}
                {c.instructor ? ` with ${c.instructor}` : ""} ({c.seatsLeft} spot{c.seatsLeft === 1 ? "" : "s"} left)
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      <p className="mt-1.5 text-xs text-ink/40">{note}</p>
    </div>
  );
}
