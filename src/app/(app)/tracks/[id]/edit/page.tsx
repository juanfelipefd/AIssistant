import Link from "next/link";
import { notFound } from "next/navigation";

import { withDb } from "@/db";
import { trackStatus } from "@/db/schema";
import { getTrack, trackIdSchema } from "@/lib/tracks";

import { EditTrackForm } from "./edit-track-form";

export const dynamic = "force-dynamic";

export default async function EditTrackPage({ params }: PageProps<"/tracks/[id]/edit">) {
  const id = trackIdSchema.safeParse((await params).id);
  if (!id.success) notFound();

  const track = await withDb((db) => getTrack(db, id.data));
  if (!track) notFound();

  return (
    <div className="flex flex-col gap-4">
      <Link
        href={`/tracks/${track.id}`}
        className="text-sm text-zinc-600 underline underline-offset-4 dark:text-zinc-400"
      >
        ← Back to {track.name}
      </Link>
      <h1 className="text-xl font-semibold">Edit track</h1>
      <EditTrackForm
        track={{
          id: track.id,
          name: track.name,
          charter: track.charter,
          weekly_minutes_target: track.weekly_minutes_target,
          status: track.status,
        }}
        statuses={[...trackStatus.enumValues]}
      />
    </div>
  );
}
