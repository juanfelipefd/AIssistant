import "server-only";

import { neonConfig, Pool } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-serverless";
import ws from "ws";

import type { Tx } from "@/db";
import * as schema from "@/db/schema";
import { tracks } from "@/db/schema";
import { saveMemory } from "@/lib/memory";

// Test-only helpers. DB tests run against the Neon `test` branch
// (DATABASE_URL_TEST), never the real database, inside a transaction that is
// always rolled back — nothing persists, and the track_relevance append-only
// trigger is never involved.

/**
 * The test database URL, or a thrown error. Checked when this module loads,
 * so a misconfigured suite fails before its first test instead of silently
 * running against production — the real database holds the bitácora.
 */
function testDatabaseUrl(): string {
  const testUrl = process.env.DATABASE_URL_TEST;
  if (!testUrl) {
    throw new Error(
      "REFUSING TO RUN: DATABASE_URL_TEST is not set. DB tests only run " +
        "against the Neon test branch, never the real database. Set it in .env.local.",
    );
  }
  const realUrl = process.env.DATABASE_URL;
  if (realUrl && sameDatabase(testUrl, realUrl)) {
    throw new Error(
      "REFUSING TO RUN: DATABASE_URL_TEST points at the same database as " +
        "DATABASE_URL. Point it at the Neon test branch.",
    );
  }
  return testUrl;
}

/** Same host and database name — credentials or query params don't make it a different database. */
function sameDatabase(a: string, b: string): boolean {
  try {
    const [x, y] = [new URL(a), new URL(b)];
    return x.hostname === y.hostname && x.pathname === y.pathname;
  } catch {
    return a === b;
  }
}

const TEST_DATABASE_URL = testDatabaseUrl();
// Belt and braces: anything in a test process that reaches for the app's
// withDb() gets the test branch too.
process.env.DATABASE_URL = TEST_DATABASE_URL;

neonConfig.webSocketConstructor = ws;

class Rollback extends Error {}

export async function inRolledBackTransaction(fn: (tx: Tx) => Promise<void>) {
  const pool = new Pool({ connectionString: TEST_DATABASE_URL });
  try {
    await drizzle(pool, { schema }).transaction(async (tx) => {
      await fn(tx);
      throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  } finally {
    await pool.end();
  }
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
