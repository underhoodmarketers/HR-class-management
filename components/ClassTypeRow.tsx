"use client";

import { useState } from "react";
import { updateClassType, deleteClassType } from "@/app/actions/admin";
import ConfirmDeleteButton from "./ConfirmDeleteButton";
import { SubmitButton } from "./SubmitButton";

/** One class type in the list, with inline Edit and (when unused) Delete. */
export default function ClassTypeRow({
  type,
  classCount,
}: {
  type: { id: number; name: string; description: string | null; color: string };
  /** Classes on the calendar (past and upcoming) using this type. */
  classCount: number;
}) {
  const [editing, setEditing] = useState(false);

  if (editing) {
    return (
      <div className="bg-blush/20 p-4">
        <form action={updateClassType} onSubmit={() => setEditing(false)} className="space-y-3">
          <input type="hidden" name="id" value={type.id} />
          <div>
            <label className="label">Name</label>
            <input name="name" defaultValue={type.name} required autoFocus className="input" />
          </div>
          <div>
            <label className="label">Description</label>
            <input name="description" defaultValue={type.description ?? ""} className="input" />
          </div>
          <div>
            <label className="label">Color</label>
            <input type="color" name="color" defaultValue={type.color} className="h-10 w-20 rounded-lg border border-ink/10" />
          </div>
          <div className="flex gap-2">
            <SubmitButton className="btn-primary flex-1 py-2 text-sm">Save</SubmitButton>
            <button type="button" onClick={() => setEditing(false)} className="btn-ghost px-4 py-2 text-sm">
              Cancel
            </button>
          </div>
        </form>
      </div>
    );
  }

  return (
    <div className="flex items-center justify-between gap-3 p-4">
      <div className="flex min-w-0 items-center gap-3">
        <span className="h-8 w-1.5 shrink-0 rounded-full" style={{ background: type.color }} />
        <div className="min-w-0">
          <p className="font-medium">{type.name}</p>
          <p className="truncate text-xs text-ink/50">{type.description || "—"}</p>
          <p className="mt-0.5 text-xs text-ink/35">
            {classCount === 0 ? "Not used on the calendar" : `${classCount} class${classCount === 1 ? "" : "es"} on the calendar`}
          </p>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <button type="button" onClick={() => setEditing(true)} className="btn-ghost px-4 py-1.5 text-sm">
          Edit
        </button>
        {classCount === 0 ? (
          <ConfirmDeleteButton
            id={type.id}
            action={deleteClassType}
            confirmText={`Delete the class type "${type.name}"? No classes use it.`}
            className="rounded-full px-3 py-1.5 text-sm text-red-600 hover:bg-red-50"
          />
        ) : (
          <span
            className="px-3 py-1.5 text-xs text-ink/35"
            title="Classes on the calendar use this type, so it can't be deleted. You can rename it instead."
          >
            In use
          </span>
        )}
      </div>
    </div>
  );
}
