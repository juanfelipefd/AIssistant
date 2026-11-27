import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import { and, eq, sql } from "drizzle-orm";

import type { Tx } from "@/db";
import { memories, topicKeys } from "@/db/schema";
import { interleaveChannels, saveMemory, searchMemory } from "@/lib/memory";
import { inRolledBackTransaction, insertTestTrack } from "@/lib/test-db";

// ---------------------------------------------------------------------------
// A realistic corpus: two tracks with overlapping vocabulary ("limits",
// "series", "error", "test", "convergence"), several topic keys each, Spanish
// and English mixed the way real notes are, plus two unfiled Desk memories.
// Listed oldest first; seed() staggers created_at so the last is newest.
// ---------------------------------------------------------------------------

type Entry = {
  track: "calc" | "rust" | "desk";
  topicKey: string | null;
  what: string;
  why: string;
  learned: string;
};

const corpus: Entry[] = [
  // Calculus II — mostly Spanish, with English technical terms.
  { track: "calc", topicKey: "calculus/integrals", what: "Repasé integración por partes", why: "El parcial del 14 cubre integrales definidas", learned: "Elegir u con LIATE evita integrales más difíciles que la original" },
  { track: "calc", topicKey: "calculus/integrals", what: "Practiced substitution with trig functions", why: "Midterm problem set had three of these", learned: "Always change the limits when substituting in a definite integral" },
  { track: "calc", topicKey: "calculus/integrals", what: "Ejercicios de fracciones parciales", why: "Me trabé en la guía 3", learned: "Factorizar el denominador primero; los factores repetidos necesitan un término por potencia" },
  { track: "calc", topicKey: "calculus/limits", what: "Límites con L'Hôpital", why: "Tema base para series", learned: "Solo aplica en formas indeterminadas 0/0 o infinito sobre infinito" },
  { track: "calc", topicKey: "calculus/limits", what: "Reviewed limits at infinity", why: "Needed for improper integrals", learned: "Divide by the highest power of x in the denominator" },
  { track: "calc", topicKey: "calculus/series", what: "Criterio de la razón para series", why: "Clase del martes", learned: "Si el límite da 1 el criterio no decide; probar otro criterio" },
  { track: "calc", topicKey: "calculus/series", what: "Convergence tests overview", why: "Building a decision tree for the exam", learned: "Check the divergence test first: if terms don't go to zero, the series diverges" },
  { track: "calc", topicKey: "calculus/series", what: "Series de potencias y radio de convergencia", why: "Tema nuevo del práctico", learned: "Los extremos del intervalo se analizan por separado" },
  { track: "calc", topicKey: "calculus/improper", what: "Integral impropia de 1/x^p", why: "Aparece en casi todos los parciales", learned: "Converge si p mayor que 1; es la referencia para comparar" },
  { track: "calc", topicKey: "calculus/improper", what: "Comparison test for improper integrals", why: "Got one wrong in the quiz", learned: "Bound the integrand by a known convergent p-integral" },
  { track: "calc", topicKey: "calculus/study-method", what: "Sesión de estudio con Pomodoro", why: "Me distraigo con el celular", learned: "Cuatro bloques de 25 minutos rinden más que dos horas seguidas" },
  { track: "calc", topicKey: "calculus/study-method", what: "Error log for exam mistakes", why: "Repeating the same sign errors", learned: "Writing down each mistake once cut repeats in half" },

  // Rust side project — English, overlapping words on purpose.
  { track: "rust", topicKey: "rust/ownership", what: "Fought the borrow checker on a struct with references", why: "Parser kept two views into one buffer", learned: "Store indices instead of references when the owner outlives the borrow awkwardly" },
  { track: "rust", topicKey: "rust/ownership", what: "Read the lifetimes chapter again", why: "Error E0597 in the tokenizer", learned: "Lifetimes describe relationships, they never extend how long data lives" },
  { track: "rust", topicKey: "rust/ownership", what: "Clone vs Rc for shared AST nodes", why: "Tree nodes needed multiple parents", learned: "Rc gives shared ownership; RefCell only when mutation is required" },
  { track: "rust", topicKey: "rust/errors", what: "Switched error handling to thiserror", why: "Too many boxed dyn Error types", learned: "One enum per module keeps the question mark operator ergonomic" },
  { track: "rust", topicKey: "rust/errors", what: "Added context to errors with anyhow in the CLI", why: "Error messages said nothing about which file failed", learned: "Libraries return typed errors; binaries add context at the edges" },
  { track: "rust", topicKey: "rust/testing", what: "Wrote property tests for the tokenizer", why: "Hand-written cases missed edge limits", learned: "proptest shrinks failures to a minimal input, which makes bugs obvious" },
  { track: "rust", topicKey: "rust/testing", what: "Integration test layout", why: "Unit tests couldn't reach the public API", learned: "Files under tests/ compile as separate crates and only see public items" },
  { track: "rust", topicKey: "rust/iterators", what: "Rewrote loops as iterator chains", why: "Wanted lazy evaluation over a series of tokens", learned: "Iterator adapters are zero cost; collect only at the end" },
  { track: "rust", topicKey: "rust/iterators", what: "Implemented Iterator for the lexer", why: "So callers can use for loops and adapters", learned: "Only next is required; everything else comes for free" },
  { track: "rust", topicKey: "rust/tooling", what: "Set up clippy in CI", why: "Review comments kept repeating the same lints", learned: "Deny warnings in CI but not locally, or iteration gets painful" },
  { track: "rust", topicKey: "rust/tooling", what: "Benchmarked with criterion", why: "Suspected the tokenizer was slow", learned: "Run benchmarks on a quiet machine; noise hid a twenty percent regression" },

  // The Desk — unfiled ideas: no track, no topic key.
  { track: "desk", topicKey: null, what: "Idea: app para registrar gastos compartidos", why: "Siempre perdemos la cuenta en los viajes", learned: "Quizás alcanza con una planilla antes de programar nada" },
  { track: "desk", topicKey: null, what: "Maybe learn piano scales in the mornings", why: "Saw a video on deliberate practice", learned: "Ten minutes daily beats an hour on weekends" },
];

async function seed(tx: Tx) {
  const calc = await insertTestTrack(tx, "__test__ memory Calculus II");
  const rust = await insertTestTrack(tx, "__test__ memory Rust parser");
  const trackIds = { calc: calc.id, rust: rust.id, desk: null };

  const ids: string[] = [];
  for (const entry of corpus) {
    const trackId = trackIds[entry.track];
    const saved = await saveMemory(tx, {
      ...(trackId === null
        ? { trackId: null, topicKey: null }
        : { trackId, topicKey: entry.topicKey! }),
      what: entry.what,
      why: entry.why,
      learned: entry.learned,
      where: "",
      sourceSessionId: null,
    });
    ids.push(saved.id);
  }

  // now() is constant inside a transaction, so every row shares one
  // created_at. Stagger them a minute apart, oldest first, so recency is real.
  const idList = sql.join(ids.map((id) => sql`${id}`), sql`, `);
  // ord is 1 for the first (oldest) entry, so it gets pushed back furthest.
  await tx.execute(sql`
    UPDATE memories SET created_at = now() - ((${ids.length + 1} - x.ord) * interval '1 minute')
    FROM unnest(ARRAY[${idList}]::uuid[]) WITH ORDINALITY AS x(id, ord)
    WHERE memories.id = x.id`);

  return { calc, rust, ids };
}

const byText = (needle: string) => corpus.findIndex((e) => e.what === needle);

// ---------------------------------------------------------------------------
// saveMemory
// ---------------------------------------------------------------------------

test("saveMemory maps `where` to the location column", async () => {
  await inRolledBackTransaction(async (tx) => {
    const track = await insertTestTrack(tx, "__test__ memory where");
    const saved = await saveMemory(tx, {
      trackId: track.id,
      topicKey: "calculus/integrals",
      what: "w",
      why: "y",
      learned: "l",
      where: "Stewart ch. 7.1, exercise 12",
      sourceSessionId: null,
    });
    assert.equal(saved.where, "Stewart ch. 7.1, exercise 12");
    const [row] = await tx.select().from(memories).where(eq(memories.id, saved.id));
    assert.equal(row.location, "Stewart ch. 7.1, exercise 12");
  });
});

test("a new topic key creates its registry row", async () => {
  await inRolledBackTransaction(async (tx) => {
    const track = await insertTestTrack(tx, "__test__ memory new key");
    await saveMemory(tx, {
      trackId: track.id,
      topicKey: "calculus/series",
      what: "w",
      why: "y",
      learned: "l",
      where: "",
      sourceSessionId: null,
    });
    const rows = await tx
      .select()
      .from(topicKeys)
      .where(and(eq(topicKeys.trackId, track.id), eq(topicKeys.key, "calculus/series")));
    assert.equal(rows.length, 1);
  });
});

test("an existing topic key is reused and its last_used_at bumped", async () => {
  await inRolledBackTransaction(async (tx) => {
    const track = await insertTestTrack(tx, "__test__ memory reuse key");
    const save = () =>
      saveMemory(tx, {
        trackId: track.id,
        topicKey: "calculus/limits",
        what: "w",
        why: "y",
        learned: "l",
        where: "",
        sourceSessionId: null,
      });
    await save();
    // now() doesn't move inside this transaction, so backdate the row to make
    // a bump observable.
    const old = new Date("2020-01-01T00:00:00Z");
    const [before] = await tx
      .update(topicKeys)
      .set({ lastUsedAt: old })
      .where(eq(topicKeys.trackId, track.id))
      .returning();

    await save();

    const rows = await tx.select().from(topicKeys).where(eq(topicKeys.trackId, track.id));
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, before.id);
    assert.ok(rows[0].lastUsedAt > old, "last_used_at was not bumped");
  });
});

test("a failed memory insert rolls back the registry upsert", async () => {
  await inRolledBackTransaction(async (tx) => {
    const track = await insertTestTrack(tx, "__test__ memory rollback");
    await assert.rejects(
      saveMemory(tx, {
        trackId: track.id,
        topicKey: "calculus/never-registered",
        what: "w",
        why: "y",
        learned: "l",
        where: "",
        // No such session: the memory insert violates its FK after the
        // registry upsert has already run.
        sourceSessionId: randomUUID(),
      }),
    );
    const rows = await tx.select().from(topicKeys).where(eq(topicKeys.trackId, track.id));
    assert.deepEqual(rows, []);
  });
});

test("a Desk memory has neither track nor topic key, and creates no registry row", async () => {
  await inRolledBackTransaction(async (tx) => {
    const [{ count: before }] = await tx.select({ count: sql<number>`count(*)::int` }).from(topicKeys);
    const saved = await saveMemory(tx, {
      trackId: null,
      topicKey: null,
      what: "Unfiled idea",
      why: "y",
      learned: "l",
      where: "",
      sourceSessionId: null,
    });
    assert.equal(saved.track_id, null);
    assert.equal(saved.topic_key, null);
    const [{ count: after }] = await tx.select({ count: sql<number>`count(*)::int` }).from(topicKeys);
    assert.equal(after, before);
  });
});

test("the database rejects a topic key without a track", async () => {
  await inRolledBackTransaction(async (tx) => {
    await assert.rejects(
      tx.transaction((sp) =>
        sp.insert(memories).values({
          trackId: null,
          topicKey: "free/text",
          what: "w",
          why: "y",
          location: "",
          learned: "l",
        }),
      ),
      (error: { cause?: { constraint?: string } }) =>
        error.cause?.constraint === "memories_track_and_topic_key_together",
    );
  });
});

// ---------------------------------------------------------------------------
// searchMemory
// ---------------------------------------------------------------------------

// Seeding costs ~75 round trips, so the corpus is seeded once and every
// search assertion runs as a subtest inside the same rolled-back transaction.
test("searchMemory over the corpus", async (t) => {
  await inRolledBackTransaction(async (tx) => {
    const { calc, rust } = await seed(tx);

    await t.test("a word that appears only in `learned` is findable", async () => {
      // "shrinks" appears only in the learned field of the proptest memory.
      const results = await searchMemory(tx, { trackId: rust.id, query: "shrinks", limit: 5 });
      const text = results.filter((r) => r.channels.includes("text"));
      assert.deepEqual(text.map((r) => r.what), ["Wrote property tests for the tokenizer"]);
    });

    await t.test("searching one track never returns another track's memories", async () => {
      // "limits", "series", "error" and "test" appear in both tracks.
      for (const query of ["limits", "series", "error", "test"]) {
        for (const track of [calc, rust]) {
          const results = await searchMemory(tx, { trackId: track.id, query, limit: 50 });
          assert.ok(results.length > 0);
          for (const r of results) assert.equal(r.track_id, track.id, `"${query}" leaked across tracks`);
        }
      }
      // And the Desk only ever sees Desk memories.
      const desk = await searchMemory(tx, { trackId: null, query: "app", limit: 50 });
      assert.ok(desk.length > 0);
      for (const r of desk) assert.equal(r.track_id, null);
    });

    await t.test("the recency channel returns the newest memories even when they match nothing", async () => {
      const results = await searchMemory(tx, { trackId: rust.id, query: "shrinks", limit: 4 });
      const recent = results.filter((r) => r.channels.includes("recent") && !r.channels.includes("text"));
      assert.ok(recent.length > 0);
      for (const r of recent) assert.equal(r.rank, null);
      // The newest Rust memory doesn't mention "shrinks", and still comes back.
      assert.ok(
        recent.some((r) => r.what === corpus[byText("Benchmarked with criterion")].what),
        "newest memory missing from the recency channel",
      );
    });

    await t.test("results are deduped across channels and capped at limit", async () => {
      // "criterion" matches the newest Rust memory, so it's in both channels.
      const results = await searchMemory(tx, { trackId: rust.id, query: "criterion", limit: 3 });
      assert.equal(results.length, 3);
      assert.equal(new Set(results.map((r) => r.id)).size, 3);
      const both = results.find((r) => r.what === "Benchmarked with criterion");
      assert.deepEqual(both?.channels, ["text", "recent"]);
      assert.ok(typeof both?.rank === "number");
    });

    await t.test("mode 'text' returns only full-text matches, with no recency padding", async () => {
      const results = await searchMemory(tx, { trackId: rust.id, query: "shrinks", limit: 5, mode: "text" });
      assert.deepEqual(
        results.map((r) => [r.what, r.channels]),
        [["Wrote property tests for the tokenizer", ["text"]]],
      );
      // The default is still the blend: same query, recency fills the slots.
      const blended = await searchMemory(tx, { trackId: rust.id, query: "shrinks", limit: 5 });
      assert.equal(blended.length, 5);
    });

    await t.test("Spanish inflections match: 'integrales' finds 'integral' and vice versa", async () => {
      const textHits = async (query: string) =>
        (await searchMemory(tx, { trackId: calc.id, query, limit: 50 }))
          .filter((r) => r.channels.includes("text"))
          .map((r) => r.what);

      // Contains "integral" only (singular), never "integrales".
      const singularOnly = "Integral impropia de 1/x^p";
      // Contains "integrales" only (plural), never "integral".
      const pluralOnly = "Repasé integración por partes";
      assert.ok(!corpus[byText(singularOnly)].learned.includes("integrales"));

      assert.ok((await textHits("integrales")).includes(singularOnly), "'integrales' missed 'integral'");
      assert.ok((await textHits("integral")).includes(pluralOnly), "'integral' missed 'integrales'");
    });

    await t.test("English stemming still works on the English memories", async () => {
      // "benchmarks" (query) vs "Benchmarked" / "benchmarks" (corpus).
      const hits = (await searchMemory(tx, { trackId: rust.id, query: "benchmarking", limit: 50 }))
        .filter((r) => r.channels.includes("text"))
        .map((r) => r.what);
      assert.deepEqual(hits, ["Benchmarked with criterion"]);
    });
  });
});

// ---------------------------------------------------------------------------
// interleaveChannels — the merge, without a database
// ---------------------------------------------------------------------------

test("interleave alternates channels, merges duplicates, and stops at limit", () => {
  const row = (id: string) => ({ id });
  const merged = interleaveChannels(
    [
      { ...row("a"), rank: 0.9 },
      { ...row("b"), rank: 0.5 },
      { ...row("c"), rank: 0.1 },
    ],
    [row("x"), row("a"), row("y")],
    4,
  );
  assert.deepEqual(
    merged.map((r) => [r.id, r.channels, r.rank]),
    [
      ["a", ["text", "recent"], 0.9],
      ["x", ["recent"], null],
      ["b", ["text"], 0.5],
      ["c", ["text"], 0.1],
    ],
  );
});
