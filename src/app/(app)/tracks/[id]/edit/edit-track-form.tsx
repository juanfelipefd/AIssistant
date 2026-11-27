"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import {
  FieldError,
  FormError,
  inputClass,
  muted,
  primaryButton,
  sendJson,
  type Issue,
} from "@/app/(app)/_components/form";
import { formatMinutes } from "@/lib/format";

const STATUS_HINTS: Record<string, string> = {
  active: "In play — competes for your time.",
  paused: "On hold for now; still listed.",
  archived: "Done or dropped. Hidden from the track list; nothing is deleted.",
};

type EditableTrack = {
  id: string;
  name: string;
  charter: string;
  weekly_minutes_target: number;
  status: string;
};

export function EditTrackForm({
  track,
  statuses,
}: {
  track: EditableTrack;
  statuses: string[];
}) {
  const router = useRouter();
  const [name, setName] = useState(track.name);
  const [charter, setCharter] = useState(track.charter);
  const [minutes, setMinutes] = useState(String(track.weekly_minutes_target));
  const [status, setStatus] = useState(track.status);
  const [issues, setIssues] = useState<Issue[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const minutesNumber = Number(minutes);
  const minutesValid = Number.isInteger(minutesNumber) && minutesNumber > 0;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIssues([]);
    setError(null);
    setSaving(true);
    // Relevance is deliberately not here: it's append-only, revised from
    // the track page.
    const result = await sendJson(`/api/tracks/${track.id}`, "PATCH", {
      name,
      charter,
      weekly_minutes_target: minutesNumber,
      status,
    });
    if (result.ok) {
      router.push(`/tracks/${track.id}`);
      router.refresh();
      return;
    }
    setIssues(result.issues);
    setError(result.error);
    setSaving(false);
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-5">
      <label className="flex flex-col gap-1">
        <span className="text-sm font-medium">Name</span>
        <input required value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
        <FieldError issues={issues} path="name" />
      </label>

      <label className="flex flex-col gap-1">
        <span className="text-sm font-medium">Weekly target, in minutes</span>
        <input
          required
          type="number"
          inputMode="numeric"
          min={1}
          step={1}
          value={minutes}
          onChange={(e) => setMinutes(e.target.value)}
          className={inputClass}
        />
        <span className={muted}>
          {minutesValid ? `= ${formatMinutes(minutesNumber)} per week` : "Minutes, not hours."}
        </span>
        <FieldError issues={issues} path="weekly_minutes_target" />
      </label>

      <label className="flex flex-col gap-1">
        <span className="text-sm font-medium">Charter</span>
        <span className={muted}>Markdown.</span>
        <textarea
          value={charter}
          onChange={(e) => setCharter(e.target.value)}
          rows={10}
          className={`${inputClass} font-mono text-sm`}
        />
        <FieldError issues={issues} path="charter" />
      </label>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">Status</legend>
        {statuses.map((s) => (
          <label
            key={s}
            className="flex items-start gap-3 rounded-md border border-zinc-200 p-3 dark:border-zinc-800"
          >
            <input
              type="radio"
              name="status"
              value={s}
              checked={status === s}
              onChange={() => setStatus(s)}
              className="mt-1"
            />
            <span>
              <span className="block capitalize">{s}</span>
              <span className={`block ${muted}`}>{STATUS_HINTS[s]}</span>
            </span>
          </label>
        ))}
        <FieldError issues={issues} path="status" />
      </fieldset>

      <p className={muted}>
        Relevance isn&apos;t edited here — it&apos;s revised from the track page,
        where each change is added to its history.
      </p>

      <FormError issues={issues} error={error} />
      <button type="submit" disabled={saving} className={`${primaryButton} w-full py-3`}>
        {saving ? "Saving…" : "Save changes"}
      </button>
    </form>
  );
}
