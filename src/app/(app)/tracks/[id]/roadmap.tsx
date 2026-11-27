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
import { formatMinutes } from "@/lib/format";

type RoadmapItem = {
  id: string;
  title: string;
  description: string | null;
  position: number;
  status: string;
  estimated_minutes: number;
  topic_key: string | null;
};

const card = "rounded-md border border-zinc-200 p-4 dark:border-zinc-800";

const STATUS_LABELS: Record<string, string> = {
  todo: "To do",
  in_progress: "In progress",
  done: "Done",
  skipped: "Skipped",
};

/** Add (item undefined) or edit form. Status and position only when editing. */
function RoadmapItemForm({
  trackId,
  item,
  statuses,
  onDone,
}: {
  trackId: string;
  item?: RoadmapItem;
  statuses: string[];
  onDone: () => void;
}) {
  const { refresh, pending } = useRefresh();
  const [title, setTitle] = useState(item?.title ?? "");
  const [description, setDescription] = useState(item?.description ?? "");
  const [minutes, setMinutes] = useState(item ? String(item.estimated_minutes) : "");
  const [status, setStatus] = useState(item?.status ?? "todo");
  const [position, setPosition] = useState(item ? String(item.position) : "");
  const [topicKey, setTopicKey] = useState(item?.topic_key ?? "");
  const [issues, setIssues] = useState<Issue[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIssues([]);
    setError(null);
    setSaving(true);
    const common = {
      title,
      description: orNull(description),
      estimated_minutes: Number(minutes),
      topic_key: orNull(topicKey),
    };
    const result = item
      ? await sendJson(`/api/roadmap/${item.id}`, "PATCH", {
          ...common,
          status,
          position: Number(position),
        })
      : await sendJson(`/api/tracks/${trackId}/roadmap`, "POST", common);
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
        <span className="text-sm font-medium">Title</span>
        <input
          required
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className={inputClass}
          placeholder="Stewart 7.8, problems 12-19"
        />
        <FieldError issues={issues} path="title" />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-sm font-medium">Estimated minutes</span>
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
        <FieldError issues={issues} path="estimated_minutes" />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-sm font-medium">Description (optional)</span>
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          rows={2}
          className={inputClass}
        />
        <FieldError issues={issues} path="description" />
      </label>

      {item && (
        <>
          <label className="flex flex-col gap-1">
            <span className="text-sm font-medium">Status</span>
            <select value={status} onChange={(e) => setStatus(e.target.value)} className={inputClass}>
              {statuses.map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABELS[s] ?? s}
                </option>
              ))}
            </select>
            {status === "skipped" && (
              <span className={muted}>
                Skipped items leave the roadmap view. Nothing is deleted — use
                &ldquo;Show skipped&rdquo; to find and restore it.
              </span>
            )}
            <FieldError issues={issues} path="status" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-sm font-medium">Position</span>
            <input
              required
              type="number"
              inputMode="numeric"
              step={1}
              value={position}
              onChange={(e) => setPosition(e.target.value)}
              className={inputClass}
            />
            <span className={muted}>
              Lower comes first. Items are spaced by 100 — to move one between
              100 and 200, use 150.
            </span>
            <FieldError issues={issues} path="position" />
          </label>
        </>
      )}

      <label className="flex flex-col gap-1">
        <span className="text-sm font-medium">Topic key (optional)</span>
        <input
          value={topicKey}
          onChange={(e) => setTopicKey(e.target.value)}
          className={`${inputClass} font-mono text-sm`}
          placeholder="calculus/improper-integrals"
          autoCapitalize="none"
          autoCorrect="off"
        />
        <span className={muted}>Must already exist for this track — keys are registered by saving memories.</span>
        <FieldError issues={issues} path="topic_key" />
      </label>

      <FormError issues={issues} error={error} />
      <div className="flex gap-2">
        <button type="submit" disabled={saving || pending} className={primaryButton}>
          {saving || pending ? "Saving…" : item ? "Save" : "Add item"}
        </button>
        <button type="button" onClick={onDone} className={secondaryButton}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function RoadmapRow({
  trackId,
  item,
  statuses,
}: {
  trackId: string;
  item: RoadmapItem;
  statuses: string[];
}) {
  const [editing, setEditing] = useState(false);
  if (editing) {
    return (
      <RoadmapItemForm trackId={trackId} item={item} statuses={statuses} onDone={() => setEditing(false)} />
    );
  }
  const done = item.status === "done";
  const skipped = item.status === "skipped";
  return (
    <div className={`${card} ${skipped ? "opacity-60" : ""}`}>
      <p className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className={done || skipped ? "line-through opacity-60" : "font-medium"}>{item.title}</span>
        <span className={`${muted} tabular-nums`}>
          {formatMinutes(item.estimated_minutes)} · {item.status.replace("_", " ")}
        </span>
      </p>
      {item.description && <p className={`${muted} mt-1`}>{item.description}</p>}
      <p className={`${muted} mt-1 font-mono text-xs`}>
        #{item.position}
        {item.topic_key && ` · ${item.topic_key}`}
      </p>
      <button type="button" onClick={() => setEditing(true)} className="mt-3 text-sm underline underline-offset-4">
        Edit
      </button>
    </div>
  );
}

export function Roadmap({
  trackId,
  items,
  statuses,
  emptyText,
}: {
  trackId: string;
  items: RoadmapItem[];
  statuses: string[];
  emptyText: string;
}) {
  const [adding, setAdding] = useState(false);
  return (
    <div className="flex flex-col gap-2">
      {items.length === 0 && !adding && <p className={muted}>{emptyText}</p>}
      {items.map((item) => (
        <RoadmapRow key={item.id} trackId={trackId} item={item} statuses={statuses} />
      ))}
      {adding ? (
        <RoadmapItemForm trackId={trackId} statuses={statuses} onDone={() => setAdding(false)} />
      ) : (
        <button type="button" onClick={() => setAdding(true)} className={`${secondaryButton} self-start`}>
          + Add roadmap item
        </button>
      )}
    </div>
  );
}
