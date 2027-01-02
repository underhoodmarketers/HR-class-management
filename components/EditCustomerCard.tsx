"use client";

import { useState } from "react";
import { updateCustomer } from "@/app/actions/admin";
import { formatDob } from "@/lib/utils";
import { PHONE_INPUT_PATTERN, PHONE_INPUT_TITLE } from "@/lib/contact";

type Customer = {
  id: number;
  name: string;
  email: string;
  phone: string | null;
  dob: string | null;
  instagram: string | null;
  preferredDays: string | null;
  locationIds: number[];
};

export default function EditCustomerCard({
  customer,
  studios,
  pickedDays,
  parentEmail,
}: {
  customer: Customer;
  studios: { id: number; name: string }[];
  /** The class days picked at checkout, e.g. "Sat @ Frisco, Sun @ Frisco". */
  pickedDays?: string | null;
  /** Set for a child on a parent's account: they have no email of their own. */
  parentEmail?: string | null;
}) {
  const [editing, setEditing] = useState(false);
  const studioNames = studios
    .filter((s) => customer.locationIds.includes(s.id))
    .map((s) => s.name)
    .join(", ");

  if (editing) {
    return (
      <div className="card p-6">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-700 uppercase tracking-wide text-ink/50">Contact</h2>
          <button
            type="button"
            onClick={() => setEditing(false)}
            className="text-xs text-ink/40 hover:text-ink/60"
          >
            Cancel
          </button>
        </div>
        <form action={updateCustomer} className="space-y-3">
          <input type="hidden" name="id" value={customer.id} />
          <div>
            <label className="label">Full name</label>
            <input name="name" defaultValue={customer.name} required className="input" />
          </div>
          {parentEmail ? (
            <div>
              <label className="label">Email</label>
              <input type="hidden" name="email" value={customer.email} />
              <p className="text-sm text-ink/60">{parentEmail} (parent, change it on the parent&apos;s page)</p>
            </div>
          ) : (
            <div>
              <label className="label">Email</label>
              <input name="email" type="email" defaultValue={customer.email} required className="input" />
            </div>
          )}
          <div>
            <label className="label">Phone</label>
            <input name="phone" type="tel"
                inputMode="tel"
                pattern={PHONE_INPUT_PATTERN}
                title={PHONE_INPUT_TITLE}
                placeholder="(469) 555-0123" defaultValue={customer.phone ?? ""} required className="input" />
          </div>
          <div>
            <label className="label">Date of birth</label>
            <input
              name="dob"
              type="date"
              defaultValue={customer.dob ?? ""}
              required
              className="input"
            />
          </div>
          <div>
            <label className="label">Preferred studio(s)</label>
            <div className="flex flex-wrap gap-3 rounded-xl border border-ink/10 p-3">
              {studios.map((s) => (
                <label key={s.id} className="flex items-center gap-1.5 text-sm">
                  <input
                    type="checkbox"
                    name="locationIds"
                    value={s.id}
                    defaultChecked={customer.locationIds.includes(s.id)}
                  />
                  {s.name}
                </label>
              ))}
            </div>
          </div>
          <div>
            <label className="label">
              Preferred day(s) <span className="font-400 text-ink/40">(optional)</span>
            </label>
            <input
              name="preferredDays"
              defaultValue={customer.preferredDays ?? ""}
              placeholder="e.g. Thu & Sat"
              className="input"
            />
          </div>
          <div>
            <label className="label">Instagram</label>
            <input
              name="instagram"
              defaultValue={customer.instagram ?? ""}
              placeholder="@yourhandle"
              className="input"
            />
          </div>
          <button className="btn-primary w-full">Save</button>
        </form>
      </div>
    );
  }

  return (
    <div className="card p-6">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-700 uppercase tracking-wide text-ink/50">Contact</h2>
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="text-xs text-magenta hover:underline"
        >
          Edit
        </button>
      </div>
      <dl className="space-y-2 text-sm">
        <div><dt className="text-ink/40">Email</dt><dd>{parentEmail ? `${parentEmail} (parent)` : customer.email}</dd></div>
        <div><dt className="text-ink/40">Phone</dt><dd>{customer.phone || "—"}</dd></div>
        <div><dt className="text-ink/40">Date of birth</dt><dd>{formatDob(customer.dob)}</dd></div>
        <div><dt className="text-ink/40">Preferred studio(s)</dt><dd>{studioNames || "—"}</dd></div>
        <div>
          <dt className="text-ink/40">Preferred day(s)</dt>
          <dd>
            {customer.preferredDays ? (
              customer.preferredDays
            ) : pickedDays ? (
              <>
                {pickedDays} <span className="text-xs text-ink/40">(picked at checkout)</span>
              </>
            ) : (
              "—"
            )}
          </dd>
        </div>
        <div>
          <dt className="text-ink/40">Instagram</dt>
          <dd>
            {customer.instagram ? (
              <a
                href={`https://instagram.com/${customer.instagram}`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-magenta hover:underline"
              >
                @{customer.instagram}
              </a>
            ) : (
              "—"
            )}
          </dd>
        </div>
      </dl>
    </div>
  );
}
