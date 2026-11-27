import "server-only";

import { eq } from "drizzle-orm";

import { withDb, type Tx } from "@/db";
import { sessions, tracks } from "@/db/schema";
import { saveMemory } from "@/lib/memory";

// Test-only helpers. DB tests run against the real database inside a
// transaction that is always rolled back — nothing persists, and the
// track_relevance append-only trigger is never involved.

class Rollback extends Error {}

export async function inRolledBackTransaction(fn: (tx: Tx) => Promise<void>) {
  await withDb(async (db) => {
    try {
      await db.transaction(async (tx) => {
        await fn(tx);
        throw new Rollback();
      });
    } catch (error) {
      if (!(error instanceof Rollback)) throw error;
    }
  });
}

export async function insertTestTrack(
  tx: Tx,
  name: string,
  status: "active" | "paused" | "archived" = "active",
) {
  const [track] = await tx
    .insert(tracks)
    .values({ name, kind: "study", charter: "", weeklyMinutesTarget: 60, status })
    .returning();
  return track;
}

/**
 * Marks every real active session abandoned — inside the test's transaction,
 * so it's rolled back with everything else. Tests run against the live
 * database, and its one-active-session-per-kind index would otherwise make
 * any test that opens a session fail while you have one open.
 */
export async function setAsideActiveSessions(tx: Tx) {
  await tx
    .update(sessions)
    .set({ status: "abandoned" })
    .where(eq(sessions.status, "active"));
}

/** Registers a topic key the only way the app does: by saving a memory. */
export async function insertTestTopicKey(tx: Tx, trackId: string, key: string) {
  await saveMemory(tx, {
    trackId,
    topicKey: key,
    what: "__test__ key registration",
    why: "",
    where: "",
    learned: "",
    sourceSessionId: null,
  });
}
