"use client";

import { useState, type FormEvent } from "react";

import {
  FieldError,
  FormError,
  inputClass,
  muted,
  primaryButton,
  secondaryButton,
  sendJson,
  useRefresh,
  type Issue,
} from "@/app/(app)/_components/form";
import { WEIGHT_LABELS } from "@/lib/format";

/**
 * Appends a relevance row. Relevance is never edited: a new judgement is a
 * new entry, and the form says so.
 */
export function AddRelevanceForm({
  trackId,
  current,
}: {
  trackId: string;
  current: { weight: number; effective_from: string } | null;
}) {
  const { refresh, pending } = useRefresh();
  const [open, setOpen] = useState(false);
  const [weight, setWeight] = useState<number | null>(null);
  const [rationale, setRationale] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState("");
  const [issues, setIssues] = useState<Issue[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  function reset() {
    setOpen(false);
    setWeight(null);
    setRationale("");
    setEffectiveFrom("");
    setIssues([]);
    setError(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIssues([]);
    setError(null);
    setSaving(true);
    const result = await sendJson(`/api/tracks/${trackId}/relevance`, "POST", {
      weight,
      rationale,
      ...(effectiveFrom ? { effective_from: effectiveFrom } : {}),
    });
    setSaving(false);
    if (result.ok) {
      refresh(reset);
      return;
    }
    setIssues(result.issues);
    setError(result.error);
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={`${secondaryButton} self-start`}>
        + Add a relevance entry
      </button>
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="flex flex-col gap-4 rounded-md border-2 border-dashed border-zinc-400 p-4 dark:border-zinc-600"
    >
      <div className="flex flex-col gap-1">
        <p className="font-semibold">New relevance entry</p>
        <p className={muted}>
          This <strong>adds</strong> to the history — it doesn&apos;t change or
          remove anything.
          {current &&
            ` The current entry (${current.weight}, since ${current.effective_from}) stays in the history exactly as it is.`}{" "}
          Once this one takes effect, it becomes the current relevance.
        </p>
      </div>

      <div className="flex flex-col gap-2" role="radiogroup" aria-label="Weight">
        <span className="text-sm font-medium">Weight</span>
        {[1, 2, 3, 4, 5].map((w) => (
          <label key={w} className="flex items-center gap-3">
            <input
              type="radio"
              name="relevance-weight"
              required
              checked={weight === w}
              onChange={() => setWeight(w)}
            />
            <span className="w-4 font-semibold tabular-nums">{w}</span>
            <span className="text-sm">{WEIGHT_LABELS[w]}</span>
          </label>
        ))}
        <FieldError issues={issues} path="weight" />
      </div>

      <label className="flex flex-col gap-1">
        <span className="text-sm font-medium">Why — what changed?</span>
        <textarea
          required
          value={rationale}
          onChange={(e) => setRationale(e.target.value)}
          rows={3}
          className={inputClass}
        />
        <FieldError issues={issues} path="rationale" />
      </label>

      <label className="flex flex-col gap-1">
        <span className="text-sm font-medium">Takes effect (optional)</span>
        <input
          type="date"
          value={effectiveFrom}
          onChange={(e) => setEffectiveFrom(e.target.value)}
          className={inputClass}
        />
        <span className={muted}>
          Leave empty for today. A future date schedules the change — e.g.
          &ldquo;after the exam, this drops to 2&rdquo;.
        </span>
        <FieldError issues={issues} path="effective_from" />
      </label>

      <FormError issues={issues} error={error} />
      <div className="flex gap-2">
        <button type="submit" disabled={saving || pending} className={primaryButton}>
          {saving || pending ? "Adding…" : "Add to history"}
        </button>
        <button type="button" onClick={reset} className={secondaryButton}>
          Cancel
        </button>
      </div>
    </form>
  );
}
