"use client";

import { useState } from "react";
import { updateProfile } from "@/app/actions/profile";
import { formatDob } from "@/lib/utils";
import { PHONE_INPUT_PATTERN, PHONE_INPUT_TITLE } from "@/lib/contact";

type Profile = {
  name: string;
  email: string;
  phone: string | null;
  dob: string | null;
  instagram: string | null;
  locationIds: number[];
};

export default function EditProfileCard({
  profile,
  studios,
}: {
  profile: Profile;
  studios: { id: number; name: string }[];
}) {
  const [editing, setEditing] = useState(false);
  const studioNames = studios
    .filter((s) => profile.locationIds.includes(s.id))
    .map((s) => s.name)
    .join(", ");

  if (editing) {
    return (
      <div className="card p-6">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-600">Your details</h2>
          <button
            type="button"
            onClick={() => setEditing(false)}
            className="text-xs text-ink/40 hover:text-ink/60"
          >
            Cancel
          </button>
        </div>
        <form action={updateProfile} className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label">Full name</label>
              <input name="name" defaultValue={profile.name} required className="input" />
            </div>
            <div>
              <label className="label">Email</label>
              <input name="email" type="email" defaultValue={profile.email} required className="input" />
            </div>
            <div>
              <label className="label">Phone</label>
              <input name="phone" type="tel"
                inputMode="tel"
                pattern={PHONE_INPUT_PATTERN}
                title={PHONE_INPUT_TITLE}
                placeholder="(469) 555-0123" defaultValue={profile.phone ?? ""} required className="input" />
            </div>
            <div>
              <label className="label">Date of birth</label>
              <input
                name="dob"
                type="date"
                defaultValue={profile.dob ?? ""}
                required
                className="input"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="label">Preferred studio(s)</label>
              <div className="flex flex-wrap gap-3 rounded-xl border border-ink/10 p-3">
                {studios.map((s) => (
                  <label key={s.id} className="flex items-center gap-1.5 text-sm">
                    <input
                      type="checkbox"
                      name="locationIds"
                      value={s.id}
                      defaultChecked={profile.locationIds.includes(s.id)}
                    />
                    {s.name}
                  </label>
                ))}
              </div>
            </div>
            <div>
              <label className="label">Instagram</label>
              <input
                name="instagram"
                defaultValue={profile.instagram ?? ""}
                placeholder="@yourhandle"
                className="input"
              />
            </div>
          </div>
          <button className="btn-primary w-full">Save changes</button>
        </form>
      </div>
    );
  }

  return (
    <div className="card p-6">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="font-600">Your details</h2>
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="text-xs text-magenta hover:underline"
        >
          Edit
        </button>
      </div>
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        <div><dt className="text-ink/40">Full name</dt><dd>{profile.name}</dd></div>
        <div><dt className="text-ink/40">Email</dt><dd>{profile.email}</dd></div>
        <div><dt className="text-ink/40">Phone</dt><dd>{profile.phone || "—"}</dd></div>
        <div><dt className="text-ink/40">Date of birth</dt><dd>{formatDob(profile.dob)}</dd></div>
        <div><dt className="text-ink/40">Preferred studio(s)</dt><dd>{studioNames || "—"}</dd></div>
        <div>
          <dt className="text-ink/40">Instagram</dt>
          <dd>
            {profile.instagram ? (
              <a
                href={`https://instagram.com/${profile.instagram}`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-magenta hover:underline"
              >
                @{profile.instagram}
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
