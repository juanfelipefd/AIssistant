import Link from "next/link";
import { notFound } from "next/navigation";
import ReactMarkdown from "react-markdown";

import { withDb } from "@/db";
import { roadmapItemStatus } from "@/db/schema";
import { listDeadlines } from "@/lib/deadlines";
import { daysUntil, formatMinutes, WEIGHT_LABELS } from "@/lib/format";
import { listRoadmapItems } from "@/lib/roadmap";
import { getTrack, trackIdSchema } from "@/lib/tracks";

import { Deadlines } from "./deadlines";
import { AddRelevanceForm } from "./relevance-form";
import { Roadmap } from "./roadmap";

export const dynamic = "force-dynamic";

const muted = "text-sm text-zinc-600 dark:text-zinc-400";
const card = "rounded-md border border-zinc-200 p-4 dark:border-zinc-800";
const link = "text-sm text-zinc-600 underline underline-offset-4 dark:text-zinc-400";

function Section({
  title,
  action,
  children,
}: {
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-600 dark:text-zinc-400">
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export default async function TrackPage({ params, searchParams }: PageProps<"/tracks/[id]">) {
  const id = trackIdSchema.safeParse((await params).id);
  if (!id.success) notFound();
  const includeSkipped = (await searchParams).include_skipped === "true";

  const [track, deadlines, roadmap] = await withDb((db) =>
    Promise.all([
      getTrack(db, id.data),
      listDeadlines(db, id.data),
      listRoadmapItems(db, id.data, { includeSkipped }),
    ]),
  );
  if (!track || !deadlines || !roadmap) notFound();

  const current = track.current_relevance;
  const trackUrl = `/tracks/${track.id}`;

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <div className="flex items-baseline justify-between gap-4">
          <h1 className="text-2xl font-semibold">{track.name}</h1>
          <Link href={`${trackUrl}/edit`} className={link}>
            Edit
          </Link>
        </div>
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
        <AddRelevanceForm
          trackId={track.id}
          current={current ? { weight: current.weight, effective_from: current.effective_from } : null}
        />
      </Section>

      <Section title="Charter">
        {track.charter.trim() ? (
          <div className={`${card} prose prose-zinc max-w-none dark:prose-invert`}>
            <ReactMarkdown>{track.charter}</ReactMarkdown>
          </div>
        ) : (
          <p className={muted}>
            No charter written yet. <Link href={`${trackUrl}/edit`} className="underline underline-offset-4">Write one</Link>.
          </p>
        )}
      </Section>

      <Section title="Deadlines">
        <Deadlines trackId={track.id} deadlines={deadlines} />
      </Section>

      <Section
        title="Roadmap"
        action={
          <Link
            href={includeSkipped ? trackUrl : `${trackUrl}?include_skipped=true`}
            className={link}
            scroll={false}
          >
            {includeSkipped ? "Hide skipped" : "Show skipped"}
          </Link>
        }
      >
        <Roadmap
          trackId={track.id}
          items={roadmap}
          statuses={[...roadmapItemStatus.enumValues]}
          emptyText={track.kind === "habit" ? "None — normal for a habit." : "No items yet."}
        />
      </Section>

      <Section title="Relevance history — newest first">
        <p className={muted}>Every judgement ever made for this track. Entries are never edited or removed.</p>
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
