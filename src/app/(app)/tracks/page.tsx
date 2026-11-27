import Link from "next/link";

import { withDb } from "@/db";
import { formatMinutes } from "@/lib/format";
import { listTracks } from "@/lib/tracks";

export const dynamic = "force-dynamic";

export default async function TracksPage({ searchParams }: PageProps<"/tracks">) {
  const includeArchived = (await searchParams).include_archived === "true";
  const tracks = await withDb((db) => listTracks(db, { includeArchived }));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-baseline justify-between gap-4">
        <h1 className="text-xl font-semibold">Tracks</h1>
        <Link
          href={includeArchived ? "/tracks" : "/tracks?include_archived=true"}
          className="text-sm text-zinc-600 underline underline-offset-4 dark:text-zinc-400"
        >
          {includeArchived ? "Hide archived" : "Show archived"}
        </Link>
      </div>

      {tracks.length === 0 ? (
        <p className="rounded-md border border-dashed border-zinc-300 p-6 text-center text-sm text-zinc-600 dark:border-zinc-700 dark:text-zinc-400">
          {includeArchived ? "No tracks yet." : "No active tracks (archived ones are hidden)."}{" "}
          <Link href="/tracks/new" className="underline underline-offset-4">
            Create one
          </Link>
          .
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {tracks.map((track) => (
            <li key={track.id}>
              <Link
                href={`/tracks/${track.id}`}
                className="flex items-center justify-between gap-3 rounded-md border border-zinc-200 p-4 hover:border-zinc-400 dark:border-zinc-800 dark:hover:border-zinc-600"
              >
                <div className="min-w-0">
                  <p className="truncate font-medium">{track.name}</p>
                  <p className="text-sm text-zinc-600 dark:text-zinc-400">
                    {track.kind} · {formatMinutes(track.weekly_minutes_target)} / week
                    {track.status !== "active" && ` · ${track.status}`}
                  </p>
                </div>
                <div
                  className="shrink-0 text-right"
                  title="Current relevance (1-5)"
                >
                  <p className="text-xl font-semibold tabular-nums">
                    {track.current_relevance?.weight ?? "–"}
                  </p>
                  <p className="text-xs text-zinc-600 dark:text-zinc-400">relevance</p>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
