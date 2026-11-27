import "server-only";

import { and, desc, eq, isNull, sql } from "drizzle-orm";

import type { Db, Tx } from "@/db";
import { memories, topicKeys } from "@/db/schema";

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
