import { NextResponse, type NextRequest } from "next/server";

import { withDb } from "@/db";
import { requireSession } from "@/lib/auth";
import { invalidField, readJson, validate } from "@/lib/http";
import {
  ActiveSessionExistsError,
  listSessions,
  listSessionsQuerySchema,
  openSession,
  openSessionSchema,
  TrackArchivedError,
  TrackNotFoundError,
} from "@/lib/sessions";

/**
 * Opens a session: { track_id } for a track session, { track_id: null } for
 * a Desk chat. 201 with { session, auto_abandoned } — auto_abandoned is the
 * stale session of the same kind that was closed to make room, or null.
 * 409 with { active_session } when a recent one is still open.
 */
export async function POST(request: NextRequest) {
  const denied = await requireSession(request);
  if (denied) return denied;

  const input = await readJson(request, openSessionSchema);
  if (!input.ok) return input.response;

  try {
    const opened = await withDb((db) => openSession(db, { trackId: input.data.track_id }));
    return NextResponse.json(opened, { status: 201 });
  } catch (error) {
    if (error instanceof TrackNotFoundError) {
      return invalidField("track_id", "track does not exist");
    }
    if (error instanceof TrackArchivedError) {
      return invalidField("track_id", "track is archived");
    }
    if (error instanceof ActiveSessionExistsError) {
      return NextResponse.json(
        {
          error: `A ${error.active.kind} session is already active — resume or abandon it`,
          active_session: error.active,
        },
        { status: 409 },
      );
    }
    throw error;
  }
}

/** Recent sessions, newest first. ?track_id= filters; ?limit= (default 20, max 100). */
export async function GET(request: NextRequest) {
  const denied = await requireSession(request);
  if (denied) return denied;

  const query = validate(
    listSessionsQuerySchema,
    Object.fromEntries(request.nextUrl.searchParams),
  );
  if (!query.ok) return query.response;

  const sessions = await withDb((db) =>
    listSessions(db, { trackId: query.data.track_id, limit: query.data.limit }),
  );
  return NextResponse.json(sessions);
}
