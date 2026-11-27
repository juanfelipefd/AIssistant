import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import { eq, sql } from "drizzle-orm";

import type { Tx } from "@/db";
import { messages, sessions } from "@/db/schema";
import { SessionNotActiveError } from "@/lib/memory";
import {
  abandonSession,
  ActiveSessionExistsError,
  closeSession,
  getActiveSession,
  getSession,
  listSessions,
  openSession,
  TrackArchivedError,
  TrackNotFoundError,
} from "@/lib/sessions";
import {
  inRolledBackTransaction,
  insertTestTrack,
  setAsideActiveSessions,
} from "@/lib/test-db";

const handoff = {
  done: "Worked through 7.8 problems 1-6",
  stopped: "Problem 7, the substitution step",
  next: "Finish problem 7",
  blockers: null,
};

/** Runs `fn` in a savepoint and returns the violated constraint's name. */
async function violatedConstraint(tx: Tx, fn: (sp: Tx) => Promise<unknown>) {
  try {
    await tx.transaction(async (sp) => {
      await fn(sp);
    });
  } catch (error) {
    return (error as { cause?: { constraint?: string } }).cause?.constraint;
  }
  return undefined;
}

/** An active session that started `hours` ago (transaction time). */
async function insertActiveSession(tx: Tx, trackId: string | null, hours: number) {
  const [row] = await tx
    .insert(sessions)
    .values({
      kind: trackId === null ? "open" : "track",
      trackId,
      startedAt: sql`now() - make_interval(hours => ${hours})`,
    })
    .returning();
  return row;
}

// ---------------------------------------------------------------------------
// Database-level invariants
// ---------------------------------------------------------------------------

test("the database rejects a kind that disagrees with track_id, both ways", async () => {
  await inRolledBackTransaction(async (tx) => {
    const track = await insertTestTrack(tx, "__test__ kind check");
    await setAsideActiveSessions(tx);

    assert.equal(
      await violatedConstraint(tx, (sp) =>
        sp.insert(sessions).values({ kind: "track", trackId: null }),
      ),
      "sessions_kind_matches_track",
      "a track session without a track was accepted",
    );
    assert.equal(
      await violatedConstraint(tx, (sp) =>
        sp.insert(sessions).values({ kind: "open", trackId: track.id }),
      ),
      "sessions_kind_matches_track",
      "a Desk chat with a track was accepted",
    );
  });
});

test("one active track session and one active Desk chat, never two of either", async () => {
  await inRolledBackTransaction(async (tx) => {
    const a = await insertTestTrack(tx, "__test__ one active a");
    const b = await insertTestTrack(tx, "__test__ one active b");
    await setAsideActiveSessions(tx);

    // Both kinds active at once: allowed.
    await tx.insert(sessions).values([
      { kind: "track", trackId: a.id },
      { kind: "open", trackId: null },
    ]);

    // A second of either: rejected — even on a different track.
    assert.equal(
      await violatedConstraint(tx, (sp) =>
        sp.insert(sessions).values({ kind: "track", trackId: b.id }),
      ),
      "sessions_one_active_per_kind_idx",
    );
    assert.equal(
      await violatedConstraint(tx, (sp) =>
        sp.insert(sessions).values({ kind: "open", trackId: null }),
      ),
      "sessions_one_active_per_kind_idx",
    );

    // Ended sessions don't count.
    await tx.insert(sessions).values([
      { kind: "track", trackId: b.id, status: "closed" },
      { kind: "open", trackId: null, status: "abandoned" },
    ]);
  });
});

// ---------------------------------------------------------------------------
// openSession
// ---------------------------------------------------------------------------

test("openSession derives the kind from the track", async () => {
  await inRolledBackTransaction(async (tx) => {
    const track = await insertTestTrack(tx, "__test__ open kind");
    await setAsideActiveSessions(tx);

    const onTrack = await openSession(tx, { trackId: track.id });
    assert.equal(onTrack.session.kind, "track");
    assert.equal(onTrack.session.track_id, track.id);
    assert.equal(onTrack.session.status, "active");
    assert.equal(onTrack.auto_abandoned, null);

    // A Desk chat opens alongside it.
    const desk = await openSession(tx, { trackId: null });
    assert.equal(desk.session.kind, "open");
    assert.equal(desk.session.track_id, null);
    assert.equal(desk.auto_abandoned, null);
  });
});

test("openSession rejects an unknown track and an archived one; a paused one opens", async () => {
  await inRolledBackTransaction(async (tx) => {
    await setAsideActiveSessions(tx);
    await assert.rejects(openSession(tx, { trackId: randomUUID() }), TrackNotFoundError);

    const archived = await insertTestTrack(tx, "__test__ open archived", "archived");
    await assert.rejects(openSession(tx, { trackId: archived.id }), TrackArchivedError);

    const paused = await insertTestTrack(tx, "__test__ open paused", "paused");
    assert.equal((await openSession(tx, { trackId: paused.id })).session.status, "active");
  });
});

test("openSession refuses a second session of a kind opened under 12 hours ago", async () => {
  await inRolledBackTransaction(async (tx) => {
    const a = await insertTestTrack(tx, "__test__ stale 11h a");
    const b = await insertTestTrack(tx, "__test__ stale 11h b");
    await setAsideActiveSessions(tx);
    const recent = await insertActiveSession(tx, a.id, 11);

    await assert.rejects(
      openSession(tx, { trackId: b.id }),
      (error: unknown) =>
        error instanceof ActiveSessionExistsError && error.active.id === recent.id,
    );
    const [row] = await tx.select().from(sessions).where(eq(sessions.id, recent.id));
    assert.equal(row.status, "active", "an 11-hour-old session was abandoned");

    // Same rule for the Desk.
    await insertActiveSession(tx, null, 11);
    await assert.rejects(openSession(tx, { trackId: null }), ActiveSessionExistsError);
  });
});

test("openSession auto-abandons a session of the same kind left open over 12 hours", async () => {
  await inRolledBackTransaction(async (tx) => {
    const a = await insertTestTrack(tx, "__test__ stale 13h a");
    const b = await insertTestTrack(tx, "__test__ stale 13h b");
    await setAsideActiveSessions(tx);
    const stale = await insertActiveSession(tx, a.id, 13);
    // A stale Desk chat is a different kind: opening a track session leaves it.
    const staleDesk = await insertActiveSession(tx, null, 13);

    const opened = await openSession(tx, { trackId: b.id });
    assert.equal(opened.session.track_id, b.id);
    assert.equal(opened.auto_abandoned?.id, stale.id, "didn't report the abandon");
    assert.equal(opened.auto_abandoned?.status, "abandoned");

    const [row] = await tx.select().from(sessions).where(eq(sessions.id, stale.id));
    assert.equal(row.status, "abandoned");
    assert.equal(row.actualMinutes, 0);
    assert.equal(row.handoffDone, null);
    assert.ok(row.endedAt instanceof Date, "ended_at not set");

    const [desk] = await tx.select().from(sessions).where(eq(sessions.id, staleDesk.id));
    assert.equal(desk.status, "active", "a track open touched the Desk");
  });
});

// ---------------------------------------------------------------------------
// close / abandon
// ---------------------------------------------------------------------------

test("closeSession writes the handoff once; closing again raises", async () => {
  await inRolledBackTransaction(async (tx) => {
    const track = await insertTestTrack(tx, "__test__ close twice");
    await setAsideActiveSessions(tx);
    const { session } = await openSession(tx, { trackId: track.id });

    const closed = await closeSession(tx, session.id, handoff, 45);
    assert.equal(closed?.status, "closed");
    assert.equal(closed?.actual_minutes, 45);
    assert.equal(closed?.handoff.next, handoff.next);

    await assert.rejects(
      closeSession(tx, session.id, { ...handoff, next: "rewritten" }, 90),
      SessionNotActiveError,
    );
    const detail = await getSession(tx, session.id);
    assert.equal(detail?.handoff?.next, handoff.next);
    assert.equal(detail?.actual_minutes, 45);

    assert.equal(await closeSession(tx, randomUUID(), handoff, 10), null);
  });
});

test("abandonSession ends a session with no handoff and zero minutes, once", async () => {
  await inRolledBackTransaction(async (tx) => {
    const track = await insertTestTrack(tx, "__test__ abandon");
    await setAsideActiveSessions(tx);
    const { session } = await openSession(tx, { trackId: track.id });

    const abandoned = await abandonSession(tx, session.id);
    assert.equal(abandoned?.status, "abandoned");
    assert.equal(abandoned?.actual_minutes, 0);
    assert.equal(abandoned?.handoff, null);
    assert.ok(abandoned?.ended_at, "ended_at not set");

    await assert.rejects(abandonSession(tx, session.id), SessionNotActiveError);
    // An abandoned session can't be closed after the fact either.
    await assert.rejects(closeSession(tx, session.id, handoff, 30), SessionNotActiveError);
    assert.equal(await abandonSession(tx, randomUUID()), null);
  });
});

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

test("getSession returns the session with its messages in order", async () => {
  await inRolledBackTransaction(async (tx) => {
    const track = await insertTestTrack(tx, "__test__ get session");
    await setAsideActiveSessions(tx);
    const { session } = await openSession(tx, { trackId: track.id });
    // Inserted out of order; the two with equal created_at fall back to id.
    const low = "00000000-0000-4000-8000-000000000001";
    const high = "ffffffff-ffff-4fff-bfff-ffffffffffff";
    await tx.insert(messages).values([
      { id: high, sessionId: session.id, role: "assistant", content: [{ type: "text", text: "third" }], createdAt: sql`now()` },
      { id: randomUUID(), sessionId: session.id, role: "user", content: [{ type: "text", text: "first" }], createdAt: sql`now() - interval '1 minute'` },
      { id: low, sessionId: session.id, role: "user", content: [{ type: "text", text: "second" }], createdAt: sql`now()` },
    ]);

    const detail = await getSession(tx, session.id);
    assert.equal(detail?.id, session.id);
    assert.deepEqual(
      detail?.messages.map((m) => (m.content as { text: string }[])[0].text),
      ["first", "second", "third"],
    );
    assert.equal(detail?.messages[0].role, "user");
    assert.equal(typeof detail?.messages[0].created_at, "string");

    assert.equal(await getSession(tx, randomUUID()), null);
  });
});

test("getActiveSession answers per kind", async () => {
  await inRolledBackTransaction(async (tx) => {
    const track = await insertTestTrack(tx, "__test__ active per kind");
    await setAsideActiveSessions(tx);
    assert.equal(await getActiveSession(tx, "track"), null);
    assert.equal(await getActiveSession(tx, "open"), null);

    const { session } = await openSession(tx, { trackId: track.id });
    assert.equal((await getActiveSession(tx, "track"))?.id, session.id);
    assert.equal(await getActiveSession(tx, "open"), null);
  });
});

test("listSessions is newest first, filtered by track, capped by limit", async () => {
  await inRolledBackTransaction(async (tx) => {
    const a = await insertTestTrack(tx, "__test__ list a");
    const b = await insertTestTrack(tx, "__test__ list b");
    const at = (iso: string) => new Date(iso);
    const ended = { status: "closed" as const, actualMinutes: 30 };
    const [older, newest, middle] = await tx
      .insert(sessions)
      .values([
        { kind: "track", trackId: a.id, startedAt: at("2026-11-20T10:00:00Z"), ...ended },
        { kind: "track", trackId: a.id, startedAt: at("2026-11-24T10:00:00Z"), ...ended },
        { kind: "track", trackId: a.id, startedAt: at("2026-11-22T10:00:00Z"), ...ended },
        // Far future, so it's the newest even among real sessions.
        { kind: "track", trackId: b.id, startedAt: at("2099-01-01T10:00:00Z"), ...ended },
      ])
      .returning();
    const onB = (await tx.select().from(sessions).where(eq(sessions.trackId, b.id)))[0];

    const forA = await listSessions(tx, { trackId: a.id, limit: 10 });
    assert.deepEqual(forA.map((s) => s.id), [newest.id, middle.id, older.id]);

    const capped = await listSessions(tx, { trackId: a.id, limit: 2 });
    assert.deepEqual(capped.map((s) => s.id), [newest.id, middle.id]);

    // No track filter: every track, still newest first.
    assert.deepEqual((await listSessions(tx, { limit: 1 })).map((s) => s.id), [onB.id]);
  });
});
