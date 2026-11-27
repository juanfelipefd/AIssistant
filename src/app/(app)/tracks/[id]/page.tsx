import { notFound } from "next/navigation";
import ReactMarkdown from "react-markdown";

import { withDb } from "@/db";
import { listDeadlines } from "@/lib/deadlines";
import { daysUntil, formatDaysUntil, formatMinutes, WEIGHT_LABELS } from "@/lib/format";
import { listRoadmapItems } from "@/lib/roadmap";
import { getTrack, trackIdSchema } from "@/lib/tracks";

export const dynamic = "force-dynamic";

const muted = "text-sm text-zinc-600 dark:text-zinc-400";
const card = "rounded-md border border-zinc-200 p-4 dark:border-zinc-800";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-600 dark:text-zinc-400">
        {title}
      </h2>
      {children}
    </section>
  );
}

export default async function TrackPage({ params }: PageProps<"/tracks/[id]">) {
  const id = trackIdSchema.safeParse((await params).id);
  if (!id.success) notFound();

  const [track, deadlines, roadmap] = await withDb((db) =>
    Promise.all([
      getTrack(db, id.data),
      listDeadlines(db, id.data),
      listRoadmapItems(db, id.data),
    ]),
  );
  if (!track || !deadlines || !roadmap) notFound();

  const current = track.current_relevance;

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{track.name}</h1>
        <p className={muted}>
          <span className="capitalize">{track.kind}</span> ·{" "}
          {formatMinutes(track.weekly_minutes_target)} / week · {track.status}
        </p>
      </header>

      <Section title="Current relevance">
        {current ? (
          <div className={card}>
            <p className="flex items-baseline gap-2">
              <span className="text-3xl font-semibold tabular-nums">{current.weight}</span>
              <span className={muted}>
                {WEIGHT_LABELS[current.weight]} · since {current.effective_from}
              </span>
            </p>
            <p className="mt-2 whitespace-pre-wrap">{current.rationale}</p>
          </div>
        ) : (
          <p className={muted}>No relevance in effect yet (only future-dated rows).</p>
        )}
      </Section>

      <Section title="Charter">
        {track.charter.trim() ? (
          <div className={`${card} prose prose-zinc max-w-none dark:prose-invert`}>
            <ReactMarkdown>{track.charter}</ReactMarkdown>
          </div>
        ) : (
          <p className={muted}>No charter written yet.</p>
        )}
      </Section>

      <Section title="Deadlines">
        {deadlines.length === 0 ? (
          <p className={muted}>None.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {deadlines.map((deadline) => (
              <li key={deadline.id} className={card}>
                <p className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="font-medium">{deadline.label}</span>
                  <span className={`${muted} tabular-nums`}>
                    {deadline.due_date} · {formatDaysUntil(daysUntil(deadline.due_date))}
                  </span>
                </p>
                {deadline.notes && <p className={`${muted} mt-1`}>{deadline.notes}</p>}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Roadmap">
        {roadmap.length === 0 ? (
          <p className={muted}>
            {track.kind === "habit" ? "None — normal for a habit." : "No items yet."}
          </p>
        ) : (
          <ol className="flex flex-col gap-2">
            {roadmap.map((item) => (
              <li key={item.id} className={card}>
                <p className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className={item.status === "done" ? "line-through opacity-60" : "font-medium"}>
                    {item.title}
                  </span>
                  <span className={`${muted} tabular-nums`}>
                    {formatMinutes(item.estimated_minutes)} · {item.status.replace("_", " ")}
                  </span>
                </p>
                {item.description && <p className={`${muted} mt-1`}>{item.description}</p>}
              </li>
            ))}
          </ol>
        )}
      </Section>

      <Section title="Relevance history — newest first">
        <ol className="flex flex-col gap-2">
          {track.relevance_history.map((row) => (
            <li key={row.id} className={card}>
              <p className="flex items-baseline gap-2">
                <span className="font-semibold tabular-nums">{row.weight}</span>
                <span className={muted}>
                  from {row.effective_from}
                  {row.id === current?.id && " · current"}
                  {daysUntil(row.effective_from) > 0 && " · scheduled"}
                </span>
              </p>
              <p className="mt-1 whitespace-pre-wrap">{row.rationale}</p>
            </li>
          ))}
        </ol>
      </Section>
    </div>
  );
}
