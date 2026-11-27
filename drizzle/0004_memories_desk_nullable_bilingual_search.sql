ALTER TABLE "memories" ALTER COLUMN "track_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "memories" ALTER COLUMN "topic_key" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "memories" ADD CONSTRAINT "memories_track_and_topic_key_together" CHECK (("memories"."track_id" IS NULL) = ("memories"."topic_key" IS NULL));--> statement-breakpoint
-- Hand-written below this line (generated columns aren't in the Drizzle schema).
-- Memories are mixed Spanish/English, often inside one memory, and no single
-- text-search config stems both correctly. Two generated columns, one per
-- language; searchMemory matches either. Each column holds wrong stems for the
-- other language's words — harmless, because the other column has them right.
DROP INDEX "memories_search_vector_idx";--> statement-breakpoint
ALTER TABLE "memories" DROP COLUMN "search_vector";--> statement-breakpoint
ALTER TABLE "memories" ADD COLUMN "search_vector_en" tsvector GENERATED ALWAYS AS (to_tsvector('english', "what" || ' ' || "why" || ' ' || "learned")) STORED;--> statement-breakpoint
ALTER TABLE "memories" ADD COLUMN "search_vector_es" tsvector GENERATED ALWAYS AS (to_tsvector('spanish', "what" || ' ' || "why" || ' ' || "learned")) STORED;--> statement-breakpoint
CREATE INDEX "memories_search_vector_en_idx" ON "memories" USING GIN ("search_vector_en");--> statement-breakpoint
CREATE INDEX "memories_search_vector_es_idx" ON "memories" USING GIN ("search_vector_es");
