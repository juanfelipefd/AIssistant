import "server-only";

import { and, asc, desc, eq, getTableColumns, sql } from "drizzle-orm";
import { z } from "zod";

import type { Db, Tx } from "@/db";
import { messages, sessionKind, sessions, tracks } from "@/db/schema";
// The same error for closing and abandoning an ended session.
import { saveSessionSummary, SessionNotActiveError } from "@/lib/memory";

// Session lifecycle: open, read, close, abandon. A session is either a work
// session on a track (kind 'track') or a Desk chat (kind 'open', no track).
//
// Invariants:
// - At most one active session per kind (the partial unique index is the
//   backstop; openSession checks first so the caller gets a useful error).
// - A session ends exactly once — closed or abandoned, never both, never
//   twice. The handoff and minutes are write-once.
// - Closing writes the handoff, which memory.ts owns: closeSession delegates
//   to saveSessionSummary. This module owns the lifecycle, not that write.

/** An active session older than this is assumed dead (laptop died, tab lost). */
export const STALE_SESSION_HOURS = 12;

export type SessionKind = (typeof sessionKind.enumValues)[number];

// ---------------------------------------------------------------------------
// Input schemas
// ---------------------------------------------------------------------------

export const sessionIdSchema = z.uuid("session id must be a UUID");

// track_id is required, not optional: a Desk chat is an explicit null, so a
// forgotten field can't silently open the wrong kind.
export const openSessionSchema = z.strictObject({
  track_id: z.uuid("track_id must be a UUID").nullable(),
});

const handoffText = (field: string) =>
  z.string().trim().min(1, `${field} must not be empty`);

export const closeSessionSchema = z.strictObject({
  done: handoffText("done"),
  stopped: handoffText("stopped"),
  next: handoffText("next"),
  blockers: z.string().trim().nullable(),
  actual_minutes: z
    .number()
    .int("actual_minutes must be a whole number of minutes")
    .min(0, "actual_minutes must be >= 0"),
});

export const LIST_SESSIONS_DEFAULT_LIMIT = 20;
export const LIST_SESSIONS_MAX_LIMIT = 100;

export const listSessionsQuerySchema = z.strictObject({
  track_id: z.uuid("track_id must be a UUID").optional(),
  limit: z.coerce
    .number()
    .int("limit must be a whole number")
    .min(1, "limit must be >= 1")
    .max(LIST_SESSIONS_MAX_LIMIT, `limit must be <= ${LIST_SESSIONS_MAX_LIMIT}`)
    .default(LIST_SESSIONS_DEFAULT_LIMIT),
});

export const activeSessionQuerySchema = z.strictObject({
  kind: z.enum(sessionKind.enumValues),
});

export type Handoff = {
  done: string;
  stopped: string;
  next: string;
  blockers: string | null;
};

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export class TrackNotFoundError extends Error {
  constructor(readonly trackId: string) {
    super(`track ${trackId} does not exist`);
    this.name = "TrackNotFoundError";
  }
}

export class TrackArchivedError extends Error {
  constructor(readonly trackId: string) {
    super(`track ${trackId} is archived; unarchive it to open a session`);
    this.name = "TrackArchivedError";
  }
}

/**
 * A session of this kind is already open and recent enough to be real. The
 * caller decides: resume it, or abandon it and open again.
 */
export class ActiveSessionExistsError extends Error {
  constructor(readonly active: SessionJson) {
    super(`a ${active.kind} session is already active (${active.id})`);
    this.name = "ActiveSessionExistsError";
  }
}

// ---------------------------------------------------------------------------
// Serialization
// ---------------------------------------------------------------------------

type SessionRow = typeof sessions.$inferSelect;
type MessageRow = typeof messages.$inferSelect;

export type SessionJson = ReturnType<typeof sessionJson>;

function sessionJson(row: SessionRow) {
  return {
    id: row.id,
    kind: row.kind,
    track_id: row.trackId,
    status: row.status,
    started_at: row.startedAt.toISOString(),
    ended_at: row.endedAt?.toISOString() ?? null,
    actual_minutes: row.actualMinutes,
    // Only a closed session has a handoff; active and abandoned ones don't.
    handoff:
      row.status === "closed"
        ? {
            done: row.handoffDone,
            stopped: row.handoffStopped,
            next: row.handoffNext,
            blockers: row.handoffBlockers,
          }
        : null,
  };
}

function messageJson(row: MessageRow) {
  return {
    id: row.id,
    role: row.role,
    // Anthropic content blocks, verbatim.
    content: row.content,
    created_at: row.createdAt.toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------

/**
 * Opens a session. Kind is derived: a track id opens a track session, null
 * opens a Desk chat. Throws TrackNotFoundError / TrackArchivedError, and
 * ActiveSessionExistsError when a session of the same kind is open and
 * younger than STALE_SESSION_HOURS. An older one is abandoned first and
 * returned as `auto_abandoned`, so the caller can say so.
 */
export async function openSession(db: Db | Tx, { trackId }: { trackId: string | null }) {
  const kind: SessionKind = trackId === null ? "open" : "track";
  return db.transaction(async (tx) => {
    if (trackId !== null) {
      const [track] = await tx
        .select({ status: tracks.status })
        .from(tracks)
        .where(eq(tracks.id, trackId));
      if (!track) throw new TrackNotFoundError(trackId);
      if (track.status === "archived") throw new TrackArchivedError(trackId);
    }

    // Serialize opens of one kind. Without it, two opens with no active row
    // to lock would both pass the check below and the loser would hit the
    // unique index as a raw error instead of ActiveSessionExistsError.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`open_session:${kind}`}))`);

    const [active] = await tx
      .select({
        ...getTableColumns(sessions),
        stale: sql<boolean>`${sessions.startedAt} < now() - make_interval(hours => ${STALE_SESSION_HOURS})`,
      })
      .from(sessions)
      .where(and(eq(sessions.kind, kind), eq(sessions.status, "active")))
      .for("update");

    let autoAbandoned: SessionJson | null = null;
    if (active) {
      const { stale, ...row } = active;
      if (!stale) throw new ActiveSessionExistsError(sessionJson(row));
      autoAbandoned = await markAbandoned(tx, row.id);
    }

    const [row] = await tx.insert(sessions).values({ kind, trackId }).returning();
    return { session: sessionJson(row), auto_abandoned: autoAbandoned };
  });
}

/**
 * Closes an active session with its handoff. The write itself is
 * saveSessionSummary's (memory.ts). Returns null for an unknown session;
 * throws SessionNotActiveError if it already ended.
 */
export async function closeSession(
  db: Db | Tx,
  id: string,
  handoff: Handoff,
  actualMinutes: number,
) {
  return saveSessionSummary(db, { sessionId: id, ...handoff, actualMinutes });
}

/**
 * Ends a session that was opened and never worked: no handoff, zero minutes.
 * Returns null for an unknown session; throws SessionNotActiveError if it
 * already ended.
 */
export async function abandonSession(db: Db | Tx, id: string) {
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select({ status: sessions.status })
      .from(sessions)
      .where(eq(sessions.id, id))
      .for("update");
    if (!current) return null;
    if (current.status !== "active") throw new SessionNotActiveError(id, current.status);
    return markAbandoned(tx, id);
  });
}

async function markAbandoned(tx: Tx, id: string) {
  const [row] = await tx
    .update(sessions)
    .set({ status: "abandoned", endedAt: sql`now()`, actualMinutes: 0 })
    .where(eq(sessions.id, id))
    .returning();
  return sessionJson(row);
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

/** The session and its messages, oldest first. Null if unknown. */
export async function getSession(db: Db | Tx, id: string) {
  const [[row], rows] = await Promise.all([
    db.select().from(sessions).where(eq(sessions.id, id)),
    db
      .select()
      .from(messages)
      .where(eq(messages.sessionId, id))
      // id breaks created_at ties: one transaction's rows share now().
      .orderBy(asc(messages.createdAt), asc(messages.id)),
  ]);
  if (!row) return null;
  return { ...sessionJson(row), messages: rows.map(messageJson) };
}

/** The active session of a kind, or null. */
export async function getActiveSession(db: Db | Tx, kind: SessionKind) {
  const [row] = await db
    .select()
    .from(sessions)
    .where(and(eq(sessions.kind, kind), eq(sessions.status, "active")));
  return row ? sessionJson(row) : null;
}

/** Recent sessions, newest first; optionally one track's. */
export async function listSessions(
  db: Db | Tx,
  { trackId, limit }: { trackId?: string; limit: number },
) {
  if (!Number.isInteger(limit) || limit < 1) {
    throw new RangeError("limit must be a positive whole number");
  }
  const rows = await db
    .select()
    .from(sessions)
    .where(trackId === undefined ? undefined : eq(sessions.trackId, trackId))
    .orderBy(desc(sessions.startedAt), desc(sessions.id))
    .limit(limit);
  return rows.map(sessionJson);
}
