import assert from "node:assert/strict";
import { test } from "node:test";

import { daysUntil, formatDaysUntil, formatMinutes } from "@/lib/format";

test("formatMinutes", () => {
  assert.equal(formatMinutes(45), "45 min");
  assert.equal(formatMinutes(60), "1 h");
  assert.equal(formatMinutes(90), "1 h 30 min");
  assert.equal(formatMinutes(240), "4 h");
});

test("daysUntil counts Bogotá calendar days, regardless of time of day", () => {
  // Both instants are the 14th in Bogotá (UTC−5). Under UTC the evening one
  // would already be the 15th.
  const lateEvening = new Date("2026-11-15T04:59:00Z"); // 14th, 23:59 local
  const earlyMorning = new Date("2026-11-14T05:01:00Z"); // 14th, 00:01 local
  for (const now of [lateEvening, earlyMorning]) {
    assert.equal(daysUntil("2026-11-14", now), 0);
    assert.equal(daysUntil("2026-11-15", now), 1);
    assert.equal(daysUntil("2026-11-13", now), -1);
    assert.equal(daysUntil("2026-12-14", now), 30);
  }
  // Across a month/year boundary.
  assert.equal(daysUntil("2027-01-01", new Date("2026-12-31T12:00:00Z")), 1);
  // One minute before local midnight it's still the 13th.
  assert.equal(daysUntil("2026-11-14", new Date("2026-11-14T04:59:00Z")), 1);
});

test("formatDaysUntil", () => {
  assert.equal(formatDaysUntil(0), "today");
  assert.equal(formatDaysUntil(1), "tomorrow");
  assert.equal(formatDaysUntil(-1), "yesterday");
  assert.equal(formatDaysUntil(6), "in 6 days");
  assert.equal(formatDaysUntil(-3), "3 days ago");
});
