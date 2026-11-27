import assert from "node:assert/strict";
import { test } from "node:test";

import { sql } from "drizzle-orm";

import { trackRelevance } from "@/db/schema";
import { localDate } from "@/lib/format";
import { inRolledBackTransaction, insertTestTrack } from "@/lib/test-db";
import { appendRelevance, createTrack, getTrack, listTracks } from "@/lib/tracks";

// Fixture dates relative to the app's local today (never the DB's UTC current_date).
const day = (offset: number) => localDate(new Date(Date.now() + offset * 86_400_000));

test("same effective_from twice in one day: the later created_at is current", async () => {
  await inRolledBackTransaction(async (tx) => {
    const track = await insertTestTrack(tx, "__test__ tie-break");
    // Inserted latest-first, so the result can't come from insertion order.
    await tx.insert(trackRelevance).values([
      {
        trackId: track.id,
        weight: 5,
        rationale: "second thoughts, evening",
        effectiveFrom: day(0),
        createdAt: sql`now() - interval '1 hour'`,
      },
      {
        trackId: track.id,
        weight: 2,
        rationale: "first thoughts, morning",
        effectiveFrom: day(0),
        createdAt: sql`now() - interval '10 hours'`,
      },
      {
        trackId: track.id,
        weight: 1,
        rationale: "yesterday",
        effectiveFrom: day(-1),
        createdAt: sql`now() - interval '30 hours'`,
      },
      {
        trackId: track.id,
        weight: 3,
        rationale: "after the exam (future-dated)",
        effectiveFrom: day(7),
        createdAt: sql`now()`,
      },
    ]);

    const detail = await getTrack(tx, track.id);
    assert.equal(detail?.current_relevance?.rationale, "second thoughts, evening");
    assert.equal(detail?.relevance_history.length, 4);

    const listed = (await listTracks(tx)).find((t) => t.id === track.id);
    assert.equal(listed?.current_relevance?.rationale, "second thoughts, evening");
  });
});

test("tied on effective_from AND created_at: id breaks the tie, stable across queries", async () => {
  await inRolledBackTransaction(async (tx) => {
    const track = await insertTestTrack(tx, "__test__ relevance id tie");
    const low = "00000000-0000-4000-8000-000000000001";
    const high = "ffffffff-ffff-4fff-bfff-ffffffffffff";
    // One statement, one now(): identical effective_from and created_at.
    // Low id inserted first, so physical order disagrees with the expected
    // (id DESC) order.
    await tx.insert(trackRelevance).values([
      { id: low, trackId: track.id, weight: 2, rationale: "low id", effectiveFrom: day(0) },
      { id: high, trackId: track.id, weight: 4, rationale: "high id", effectiveFrom: day(0) },
    ]);

    for (let i = 0; i < 3; i++) {
      const detail = await getTrack(tx, track.id);
      assert.equal(detail?.current_relevance?.id, high);
      assert.deepEqual(detail?.relevance_history.map((r) => r.id), [high, low]);
      const listed = (await listTracks(tx)).find((t) => t.id === track.id);
      assert.equal(listed?.current_relevance?.id, high);
    }
  });
});

test("list excludes archived tracks unless explicitly included", async () => {
  await inRolledBackTransaction(async (tx) => {
    const active = await insertTestTrack(tx, "__test__ active");
    const archived = await insertTestTrack(tx, "__test__ archived", "archived");

    const defaultIds = (await listTracks(tx)).map((t) => t.id);
    assert.ok(defaultIds.includes(active.id));
    assert.ok(!defaultIds.includes(archived.id), "archived track listed by default");

    const allIds = (await listTracks(tx, { includeArchived: true })).map((t) => t.id);
    assert.ok(allIds.includes(active.id));
    assert.ok(allIds.includes(archived.id));
  });
});

// "Today" is the Bogotá calendar date. 02:00Z is 21:00 the previous evening
// in Bogotá, when the UTC date has already rolled over.
const EVENING_25TH = new Date("2026-11-26T02:00:00Z"); // Wed 25th, 21:00 local
const MIDNIGHT_26TH = new Date("2026-11-26T05:00:00Z"); // Thu 26th, 00:00 local

test("a relevance scheduled for tomorrow is not current until local midnight", async () => {
  await inRolledBackTransaction(async (tx) => {
    const track = await insertTestTrack(tx, "__test__ relevance local day");
    await tx.insert(trackRelevance).values([
      { trackId: track.id, weight: 2, rationale: "now", effectiveFrom: "2026-11-25" },
      { trackId: track.id, weight: 5, rationale: "from tomorrow", effectiveFrom: "2026-11-26" },
    ]);

    const weightAt = async (now: Date) => ({
      get: (await getTrack(tx, track.id, { now }))?.current_relevance?.weight,
      list: (await listTracks(tx, { now })).find((t) => t.id === track.id)?.current_relevance?.weight,
    });
    assert.deepEqual(await weightAt(EVENING_25TH), { get: 2, list: 2 }, "activated before local midnight");
    assert.deepEqual(await weightAt(MIDNIGHT_26TH), { get: 5, list: 5 });
  });
});

test("relevance written in the evening defaults to the local date, not tomorrow", async () => {
  await inRolledBackTransaction(async (tx) => {
    const created = await createTrack(
      tx,
      {
        name: "__test__ relevance local default",
        kind: "study",
        charter: "",
        weekly_minutes_target: 60,
        relevance: { weight: 3, rationale: "opening" },
      },
      { now: EVENING_25TH },
    );
    assert.equal(created.current_relevance.effective_from, "2026-11-25");

    const appended = await appendRelevance(
      tx,
      created.id,
      { weight: 4, rationale: "revised" },
      { now: EVENING_25TH },
    );
    assert.equal(appended?.effective_from, "2026-11-25");
  });
});
