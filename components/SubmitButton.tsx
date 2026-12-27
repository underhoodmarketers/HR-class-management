"use client";

import { useFormStatus } from "react-dom";
import { cn } from "@/lib/utils";

export function SubmitButton({
  children,
  className,
  pendingText,
  disabled = false,
}: {
  children: React.ReactNode;
  className?: string;
  pendingText?: string;
  /** Extra condition to block submitting (always disabled while pending). */
  disabled?: boolean;
}) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending || disabled}
      className={cn("btn-primary", className)}
    >
      {pending ? pendingText ?? "Working…" : children}
    </button>
  );
}
