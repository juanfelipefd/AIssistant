"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { formatMinutes, WEIGHT_LABELS } from "@/lib/format";

type Issue = { path: string; message: string };

const KIND_HINTS: Record<string, string> = {
  study: "A course, a technology, a roadmap",
  project: "Personal software, a business",
  habit: "Recurring, no roadmap — e.g. gym",
};

const inputClass =
  "w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-base text-black outline-none focus:border-zinc-500 dark:border-zinc-700 dark:bg-black dark:text-white dark:focus:border-zinc-400";

function FieldError({ issues, path }: { issues: Issue[]; path: string }) {
  const messages = issues.filter((issue) => issue.path === path);
  if (messages.length === 0) return null;
  return (
    <p className="text-sm text-red-600 dark:text-red-400">
      {messages.map((m) => m.message).join("; ")}
    </p>
  );
}

export function TrackForm({ kinds }: { kinds: string[] }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [kind, setKind] = useState(kinds[0]);
  const [charter, setCharter] = useState("");
  const [minutes, setMinutes] = useState("");
  const [weight, setWeight] = useState<number | null>(null);
  const [rationale, setRationale] = useState("");
  const [issues, setIssues] = useState<Issue[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const minutesNumber = Number(minutes);
  const minutesValid = Number.isInteger(minutesNumber) && minutesNumber > 0;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIssues([]);
    setError(null);
    setSubmitting(true);
    try {
      const response = await fetch("/api/tracks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          kind,
          charter,
          weekly_minutes_target: minutesNumber,
          relevance: { weight, rationale },
        }),
      });
      const body = await response.json();
      if (response.status === 201) {
        router.push(`/tracks/${body.id}`);
        router.refresh();
        return;
      }
      if (response.status === 400 && Array.isArray(body.issues)) {
        setIssues(body.issues);
      } else {
        setError(body.error ?? `Something went wrong (${response.status}).`);
      }
    } catch {
      setError("Couldn't reach the server. Try again.");
    }
    setSubmitting(false);
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-5">
      <label className="flex flex-col gap-1">
        <span className="text-sm font-medium">Name</span>
        <input
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          className={inputClass}
          placeholder="Calculus II"
        />
        <FieldError issues={issues} path="name" />
      </label>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">Kind</legend>
        {kinds.map((k) => (
          <label key={k} className="flex items-start gap-3 rounded-md border border-zinc-200 p-3 dark:border-zinc-800">
            <input
              type="radio"
              name="kind"
              value={k}
              checked={kind === k}
              onChange={() => setKind(k)}
              className="mt-1"
            />
            <span>
              <span className="block capitalize">{k}</span>
              <span className="block text-sm text-zinc-600 dark:text-zinc-400">{KIND_HINTS[k]}</span>
            </span>
          </label>
        ))}
        <FieldError issues={issues} path="kind" />
      </fieldset>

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
          placeholder="240"
        />
        <span className="text-sm text-zinc-600 dark:text-zinc-400">
          {minutesValid ? `= ${formatMinutes(minutesNumber)} per week` : "Minutes, not hours."}
        </span>
        <FieldError issues={issues} path="weekly_minutes_target" />
      </label>

      <label className="flex flex-col gap-1">
        <span className="text-sm font-medium">Charter</span>
        <span className="text-sm text-zinc-600 dark:text-zinc-400">
          Markdown. Purpose, scope, materials, what done looks like — and the
          role the assistant plays for this track.
        </span>
        <textarea
          value={charter}
          onChange={(e) => setCharter(e.target.value)}
          rows={8}
          className={`${inputClass} font-mono text-sm`}
          placeholder={"## Purpose\n\n## Assistant role\n"}
        />
        <FieldError issues={issues} path="charter" />
      </label>

      <fieldset className="flex flex-col gap-3 rounded-md border-2 border-black p-4 dark:border-white">
        <legend className="px-1 font-semibold">Opening relevance — required</legend>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          Every track needs one; it can&apos;t be created without it. How much
          does this matter right now, and why? You can revise it later — each
          revision is kept.
        </p>

        <div className="flex flex-col gap-2" role="radiogroup" aria-label="Weight">
          <span className="text-sm font-medium">Weight</span>
          {[1, 2, 3, 4, 5].map((w) => (
            <label key={w} className="flex items-center gap-3">
              <input
                type="radio"
                name="weight"
                value={w}
                required
                checked={weight === w}
                onChange={() => setWeight(w)}
              />
              <span className="w-4 font-semibold tabular-nums">{w}</span>
              <span className="text-sm">{WEIGHT_LABELS[w]}</span>
            </label>
          ))}
          <FieldError issues={issues} path="relevance.weight" />
        </div>

        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium">Why — in your own words</span>
          <textarea
            required
            value={rationale}
            onChange={(e) => setRationale(e.target.value)}
            rows={3}
            className={inputClass}
            placeholder="Midterm on the 14th; this is the bottleneck course."
          />
          <FieldError issues={issues} path="relevance.rationale" />
        </label>
        <FieldError issues={issues} path="relevance" />
      </fieldset>

      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

      <button
        type="submit"
        disabled={submitting}
        className="w-full rounded-md bg-black px-3 py-3 font-medium text-white disabled:opacity-50 dark:bg-white dark:text-black"
      >
        {submitting ? "Creating…" : "Create track"}
      </button>
    </form>
  );
}
