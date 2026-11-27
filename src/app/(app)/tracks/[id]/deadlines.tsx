"use client";

import { useState, type FormEvent } from "react";

import {
  FieldError,
  FormError,
  inputClass,
  muted,
  orNull,
  primaryButton,
  secondaryButton,
  sendJson,
  useRefresh,
  type Issue,
} from "@/app/(app)/_components/form";
import { daysUntil, formatDaysUntil } from "@/lib/format";

type Deadline = { id: string; label: string; due_date: string; notes: string | null };

const card = "rounded-md border border-zinc-200 p-4 dark:border-zinc-800";

/** Add (deadline undefined) or edit form; the same fields either way. */
function DeadlineForm({
  trackId,
  deadline,
  onDone,
}: {
  trackId: string;
  deadline?: Deadline;
  onDone: () => void;
}) {
  const { refresh, pending } = useRefresh();
  const [label, setLabel] = useState(deadline?.label ?? "");
  const [dueDate, setDueDate] = useState(deadline?.due_date ?? "");
  const [notes, setNotes] = useState(deadline?.notes ?? "");
  const [issues, setIssues] = useState<Issue[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIssues([]);
    setError(null);
    setSaving(true);
    const body = { label, due_date: dueDate, notes: orNull(notes) };
    const result = deadline
      ? await sendJson(`/api/deadlines/${deadline.id}`, "PATCH", body)
      : await sendJson(`/api/tracks/${trackId}/deadlines`, "POST", body);
    setSaving(false);
    if (result.ok) {
      refresh(onDone);
      return;
    }
    setIssues(result.issues);
    setError(result.error);
  }

  return (
    <form onSubmit={handleSubmit} className={`${card} flex flex-col gap-3`}>
      <label className="flex flex-col gap-1">
        <span className="text-sm font-medium">Label</span>
        <input
          required
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          className={inputClass}
          placeholder="Midterm"
        />
        <FieldError issues={issues} path="label" />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-sm font-medium">Due date</span>
        <input
          required
          type="date"
          value={dueDate}
          onChange={(e) => setDueDate(e.target.value)}
          className={inputClass}
        />
        <FieldError issues={issues} path="due_date" />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-sm font-medium">Notes (optional)</span>
        <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} className={inputClass} />
        <FieldError issues={issues} path="notes" />
      </label>
      <FormError issues={issues} error={error} />
      <div className="flex gap-2">
        <button type="submit" disabled={saving || pending} className={primaryButton}>
          {saving || pending ? "Saving…" : deadline ? "Save" : "Add deadline"}
        </button>
        <button type="button" onClick={onDone} className={secondaryButton}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function DeadlineItem({ trackId, deadline }: { trackId: string; deadline: Deadline }) {
  const { refresh, pending } = useRefresh();
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  async function handleDelete() {
    if (!window.confirm(`Delete the deadline “${deadline.label}” (${deadline.due_date})? This can't be undone.`)) {
      return;
    }
    setDeleting(true);
    const result = await sendJson(`/api/deadlines/${deadline.id}`, "DELETE");
    setDeleting(false);
    if (result.ok) {
      refresh();
    } else {
      setError(result.error ?? "Couldn't delete.");
    }
  }

  if (editing) {
    return <DeadlineForm trackId={trackId} deadline={deadline} onDone={() => setEditing(false)} />;
  }

  return (
    <div className={card}>
      <p className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="font-medium">{deadline.label}</span>
        <span className={`${muted} tabular-nums`}>
          {deadline.due_date} · {formatDaysUntil(daysUntil(deadline.due_date))}
        </span>
      </p>
      {deadline.notes && <p className={`${muted} mt-1`}>{deadline.notes}</p>}
      <div className="mt-3 flex gap-4 text-sm">
        <button type="button" onClick={() => setEditing(true)} className="underline underline-offset-4">
          Edit
        </button>
        <button
          type="button"
          onClick={handleDelete}
          disabled={deleting || pending}
          className="text-red-600 underline underline-offset-4 dark:text-red-400"
        >
          {deleting || pending ? "Deleting…" : "Delete"}
        </button>
      </div>
      {error && <p className="mt-2 text-sm text-red-600 dark:text-red-400">{error}</p>}
    </div>
  );
}

export function Deadlines({ trackId, deadlines }: { trackId: string; deadlines: Deadline[] }) {
  const [adding, setAdding] = useState(false);
  return (
    <div className="flex flex-col gap-2">
      {deadlines.length === 0 && !adding && <p className={muted}>None.</p>}
      {deadlines.map((deadline) => (
        <DeadlineItem key={deadline.id} trackId={trackId} deadline={deadline} />
      ))}
      {adding ? (
        <DeadlineForm trackId={trackId} onDone={() => setAdding(false)} />
      ) : (
        <button type="button" onClick={() => setAdding(true)} className={`${secondaryButton} self-start`}>
          + Add deadline
        </button>
      )}
    </div>
  );
}
