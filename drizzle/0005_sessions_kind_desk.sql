CREATE TYPE "public"."session_kind" AS ENUM('track', 'open');--> statement-breakpoint
DROP INDEX "sessions_one_active_idx";--> statement-breakpoint
ALTER TABLE "sessions" ALTER COLUMN "track_id" DROP NOT NULL;--> statement-breakpoint
-- Hand-edited: backfill existing rows (all of which have a track) as 'track',
-- then drop the default so every new row must state its kind.
ALTER TABLE "sessions" ADD COLUMN "kind" "session_kind" NOT NULL DEFAULT 'track';--> statement-breakpoint
ALTER TABLE "sessions" ALTER COLUMN "kind" DROP DEFAULT;--> statement-breakpoint
CREATE UNIQUE INDEX "sessions_one_active_per_kind_idx" ON "sessions" USING btree ("kind") WHERE "sessions"."status" = 'active';--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_kind_matches_track" CHECK (("sessions"."kind" = 'track') = ("sessions"."track_id" IS NOT NULL));