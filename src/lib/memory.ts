import "server-only";

import { and, desc, eq, isNull, sql } from "drizzle-orm";

import type { Db, Tx } from "@/db";
import { memories, sessions, topicKeys, tracks } from "@/db/schema";
import { APP_TIME_ZONE } from "@/lib/format";
import { listRoadmapItems } from "@/lib/roadmap";

// The memory gateway. This module is the ONLY code that touches the
// `memories` and `topic_keys` tables (docs/WORKING-RULES.md).
//
// Invariants:
// - track_id and topic_key are both set or both null. Null/null is a Desk
//   memory: an unfiled idea with no home and no thread yet. A DB CHECK backs
//   this; saveMemory rejects the mismatch before touching the database.
// - Saving a filed memory registers its topic key (or bumps last_used_at on
//   an existing one) in the same transaction as the insert. Keys are created
//   only here — never by the roadmap API.
// - Search returns two channels side by side — full-text matches and the
//   most recent memories — each result labelled with where it came from.
//   There is no blended score: weighing relevance against recency is the
//   model's judgement, not a constant in this file.

type Placement =
  | { trackId: string; topicKey: string }
  | { trackId: null; topicKey: null };

export type SaveMemoryInput = Placement & {
  what: string;
  why: string;
  /** Stored in the `location` column. */
  where: string;
  learned: string;
  sourceSessionId: string | null;
};

type MemoryRow = typeof memories.$inferSelect;

function serializeMemory(row: MemoryRow) {
  return {
    id: row.id,
    track_id: row.trackId,
    topic_key: row.topicKey,
    what: row.what,
    why: row.why,
    where: row.location,
    learned: row.learned,
    source_session_id: row.sourceSessionId,
    created_at: row.createdAt.toISOString(),
  };
}

export type Memory = ReturnType<typeof serializeMemory>;

export async function saveMemory(db: Db | Tx, input: SaveMemoryInput): Promise<Memory> {
  if ((input.trackId === null) !== (input.topicKey === null)) {
    throw new TypeError("trackId and topicKey must be both set or both null");
  }
  return db.transaction(async (tx) => {
    if (input.trackId !== null) {
      await tx
        .insert(topicKeys)
        .values({ trackId: input.trackId, key: input.topicKey })
        .onConflictDoUpdate({
          target: [topicKeys.trackId, topicKeys.key],
          set: { lastUsedAt: sql`now()` },
        });
    }
    const [row] = await tx
      .insert(memories)
      .values({
        trackId: input.trackId,
        topicKey: input.topicKey,
        what: input.what,
        why: input.why,
        location: input.where,
        learned: input.learned,
        sourceSessionId: input.sourceSessionId,
      })
      .returning();
    return serializeMemory(row);
  });
}

/** Whether `key` is registered for `trackId`. Read-only; never registers. */
export async function topicKeyExists(db: Db | Tx, trackId: string, key: string) {
  const [row] = await db
    .select({ id: topicKeys.id })
    .from(topicKeys)
    .where(and(eq(topicKeys.trackId, trackId), eq(topicKeys.key, key)));
  return row !== undefined;
}

// ---------------------------------------------------------------------------
// searchMemory
// ---------------------------------------------------------------------------

export type Channel = "text" | "recent";

export type SearchResult = Memory & {
  /** In order: "text" before "recent" when a memory is in both. */
  channels: Channel[];
  /** ts_rank of the full-text match; null when only the recency channel found it. */
  rank: number | null;
};

/**
 * Merges the two channels by taking one from each in turn (text first),
 * folding a memory already taken into a single result with both channels.
 * Stops at `limit`. No scoring — it only decides who gets the slots.
 */
export function interleaveChannels<T extends { id: string }>(
  text: (T & { rank: number })[],
  recent: T[],
  limit: number,
) {
  const out: (T & { channels: Channel[]; rank: number | null })[] = [];
  const seen = new Map<string, (typeof out)[number]>();
  const take = (row: T, channel: Channel, rank: number | null) => {
    const existing = seen.get(row.id);
    if (existing) {
      existing.channels.push(channel);
      return;
    }
    const result = { ...row, channels: [channel], rank };
    seen.set(row.id, result);
    out.push(result);
  };
  for (let i = 0; out.length < limit && (i < text.length || i < recent.length); i++) {
    if (i < text.length) take(text[i], "text", text[i].rank);
    if (out.length < limit && i < recent.length) take(recent[i], "recent", null);
  }
  return out;
}

/**
 * Searches one track's memories (or the Desk's, with trackId null).
 *
 * The query is stemmed both as English and as Spanish and matched against
 * the matching generated column; a memory matches if either does, ranked by
 * the higher of the two ts_ranks. websearch_to_tsquery accepts any user text
 * without syntax errors (quotes, `or`, `-word` work as on a search engine).
 *
 * `mode` picks the call site's need:
 * - "blend" (default) — both channels, alternated. For context assembly at
 *   session open: recency gives continuity, text gives relevance.
 * - "text" — full-text matches only. For an explicit mid-session search:
 *   the model asked a question, so recent-but-unrelated memories would only
 *   waste context.
 */
export async function searchMemory(
  db: Db | Tx,
  {
    trackId,
    query,
    limit,
    mode = "blend",
  }: { trackId: string | null; query: string; limit: number; mode?: "blend" | "text" },
): Promise<SearchResult[]> {
  if (!Number.isInteger(limit) || limit < 1) {
    throw new RangeError("limit must be a positive integer");
  }
  const ofTrack = trackId === null ? isNull(memories.trackId) : eq(memories.trackId, trackId);

  // search_vector_en / _es are generated columns that exist only in the
  // migration (drizzle/0004_*), so they're referenced as raw SQL.
  const qEn = sql`websearch_to_tsquery('english', ${query})`;
  const qEs = sql`websearch_to_tsquery('spanish', ${query})`;
  const rank = sql<number>`greatest(ts_rank("search_vector_en", ${qEn}), ts_rank("search_vector_es", ${qEs}))`;

  const [text, recent] = await Promise.all([
    db
      .select({ row: memories, rank })
      .from(memories)
      .where(and(ofTrack, sql`("search_vector_en" @@ ${qEn} OR "search_vector_es" @@ ${qEs})`))
      .orderBy(desc(rank), desc(memories.createdAt), desc(memories.id))
      .limit(limit),
    mode === "text"
      ? Promise.resolve([])
      : db
          .select()
          .from(memories)
          .where(ofTrack)
          .orderBy(desc(memories.createdAt), desc(memories.id))
          .limit(limit),
  ]);

  return interleaveChannels(
    text.map((r) => ({ ...serializeMemory(r.row), rank: Number(r.rank) })),
    recent.map(serializeMemory),
    limit,
  );
}

// ---------------------------------------------------------------------------
// saveSessionSummary — "where am I", as opposed to memories' "what do I know"
// ---------------------------------------------------------------------------

export class SessionNotActiveError extends Error {
  constructor(
    readonly sessionId: string,
    readonly status: "closed" | "abandoned",
  ) {
    super(`session ${sessionId} is ${status}, not active; a session ends exactly once`);
    this.name = "SessionNotActiveError";
  }
}

export type SessionSummaryInput = {
  sessionId: string;
  done: string;
  stopped: string;
  next: string;
  blockers: string | null;
  /** Worked minutes, as reported — not ended_at − started_at (see schema). */
  actualMinutes: number;
};

/**
 * Closes an active session: writes the handoff and the worked minutes, sets
 * ended_at and status = 'closed'. Returns null for an unknown session;
 * throws SessionNotActiveError for a closed one (all of it is write-once).
 */
export async function saveSessionSummary(db: Db | Tx, input: SessionSummaryInput) {
  if (!Number.isInteger(input.actualMinutes) || input.actualMinutes < 0) {
    throw new RangeError("actualMinutes must be a non-negative whole number");
  }
  return db.transaction(async (tx) => {
    // Row lock: two concurrent closes can't both see 'active'.
    const [current] = await tx
      .select({ status: sessions.status })
      .from(sessions)
      .where(eq(sessions.id, input.sessionId))
      .for("update");
    if (!current) return null;
    if (current.status !== "active") {
      throw new SessionNotActiveError(input.sessionId, current.status);
    }

    const [row] = await tx
      .update(sessions)
      .set({
        status: "closed",
        endedAt: sql`now()`,
        actualMinutes: input.actualMinutes,
        handoffDone: input.done,
        handoffStopped: input.stopped,
        handoffNext: input.next,
        handoffBlockers: input.blockers,
      })
      .where(eq(sessions.id, input.sessionId))
      .returning();
    return {
      id: row.id,
      kind: row.kind,
      track_id: row.trackId,
      status: row.status,
      started_at: row.startedAt.toISOString(),
      ended_at: row.endedAt!.toISOString(),
      actual_minutes: row.actualMinutes!,
      handoff: {
        done: row.handoffDone,
        stopped: row.handoffStopped,
        next: row.handoffNext,
        blockers: row.handoffBlockers,
      },
    };
  });
}

// ---------------------------------------------------------------------------
// getTrackContext — session-open assembly (SPEC §6)
// ---------------------------------------------------------------------------

/** Memories handed to the model at session open (SPEC §6: roughly 5–10). */
export const CONTEXT_MEMORY_LIMIT = 8;
/** How many upcoming todo items follow the in-progress ones. */
export const CONTEXT_NEXT_TODO_COUNT = 3;
// The week is ISO — Monday 00:00 to Sunday 23:59:59 — in APP_TIME_ZONE
// (lib/format.ts), not UTC: a UTC week flips at 19:00 Sunday in Bogotá and
// would count a Sunday-evening session toward next week. The budget is
// derived, never stored, so the zone can change without a migration.

export type ContextRoadmapItem = {
  id: string;
  title: string;
  description: string | null;
  status: "todo" | "in_progress";
  position: number;
  estimated_minutes: number;
  topic_key: string | null;
};

/**
 * Everything the model is told at session open. Plain JSON on purpose —
 * strings, numbers, nulls and arrays only, no Dates — so what Phase 3
 * serializes into the prompt is exactly this.
 */
export type TrackContext = {
  track_id: string;
  /** The instant the context was assembled for. */
  as_of: string;
  /** The latest closed session's handoff; null before the first one. */
  handoff: {
    session_id: string;
    ended_at: string;
    done: string | null;
    stopped: string | null;
    next: string | null;
    blockers: string | null;
  } | null;
  roadmap: {
    in_progress: ContextRoadmapItem[];
    next_todo: ContextRoadmapItem[];
  };
  /** searchMemory in "blend" mode, capped at CONTEXT_MEMORY_LIMIT. */
  memories: SearchResult[];
  /** Sessions are counted in the week they started. */
  budget: {
    week_start: string;
    week_end: string;
    time_zone: string;
    target_minutes: number;
    actual_minutes: number;
    /** target − actual; negative when over target. */
    remaining_minutes: number;
  };
};

/** Returns null for an unknown track. `now` is injectable for tests. */
export async function getTrackContext(
  db: Db | Tx,
  { trackId, now = new Date() }: { trackId: string; now?: Date },
): Promise<TrackContext | null> {
  const [track] = await db
    .select({ target: tracks.weeklyMinutesTarget })
    .from(tracks)
    .where(eq(tracks.id, trackId));
  if (!track) return null;

  const [items, [handoff], budget] = await Promise.all([
    listRoadmapItems(db, trackId),
    db
      .select()
      .from(sessions)
      .where(and(eq(sessions.trackId, trackId), eq(sessions.status, "closed")))
      .orderBy(desc(sessions.endedAt), desc(sessions.id))
      .limit(1),
    weekMinutes(db, trackId, now),
  ]);

  const toItem = (i: NonNullable<typeof items>[number]): ContextRoadmapItem => ({
    id: i.id,
    title: i.title,
    description: i.description,
    status: i.status as ContextRoadmapItem["status"],
    position: i.position,
    estimated_minutes: i.estimated_minutes,
    topic_key: i.topic_key,
  });
  const inProgress = (items ?? []).filter((i) => i.status === "in_progress").map(toItem);
  const nextTodo = (items ?? [])
    .filter((i) => i.status === "todo")
    .slice(0, CONTEXT_NEXT_TODO_COUNT)
    .map(toItem);

  // What the session is about: the current item, else the next one. With no
  // roadmap (a habit), the query is empty and only recency answers.
  const current = inProgress[0] ?? nextTodo[0];
  const memoryResults = await searchMemory(db, {
    trackId,
    query: current?.title ?? "",
    limit: CONTEXT_MEMORY_LIMIT,
  });

  return {
    track_id: trackId,
    as_of: now.toISOString(),
    handoff: handoff
      ? {
          session_id: handoff.id,
          ended_at: handoff.endedAt!.toISOString(),
          done: handoff.handoffDone,
          stopped: handoff.handoffStopped,
          next: handoff.handoffNext,
          blockers: handoff.handoffBlockers,
        }
      : null,
    roadmap: { in_progress: inProgress, next_todo: nextTodo },
    memories: memoryResults,
    budget: {
      week_start: budget.week_start,
      week_end: budget.week_end,
      time_zone: APP_TIME_ZONE,
      target_minutes: track.target,
      actual_minutes: budget.actual_minutes,
      remaining_minutes: track.target - budget.actual_minutes,
    },
  };
}

/** The week containing `now`, and this track's worked minutes in it. */
async function weekMinutes(db: Db | Tx, trackId: string, now: Date) {
  // `start` is a local (zone-less) Monday 00:00; AT TIME ZONE turns it back
  // into an instant for comparing against started_at. Half-open interval.
  const result = await db.execute<{ week_start: string; week_end: string; actual_minutes: number }>(sql`
    WITH w AS (
      SELECT date_trunc('week', ${now.toISOString()}::timestamptz AT TIME ZONE ${APP_TIME_ZONE}) AS start
    )
    SELECT
      to_char(w.start, 'YYYY-MM-DD') AS week_start,
      to_char(w.start + interval '6 days', 'YYYY-MM-DD') AS week_end,
      coalesce(sum(s.actual_minutes), 0)::int AS actual_minutes
    FROM w
    LEFT JOIN sessions s
      ON s.track_id = ${trackId}
     AND s.started_at >= (w.start AT TIME ZONE ${APP_TIME_ZONE})
     AND s.started_at < ((w.start + interval '7 days') AT TIME ZONE ${APP_TIME_ZONE})
    GROUP BY w.start`);
  return result.rows[0];
}
