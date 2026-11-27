import { NextResponse, type NextRequest } from "next/server";

import { withDb } from "@/db";
import { requireSession } from "@/lib/auth";
import { notFound, readJson, validate } from "@/lib/http";
import { SessionNotActiveError } from "@/lib/memory";
import { closeSession, closeSessionSchema, sessionIdSchema } from "@/lib/sessions";

/**
 * Closes an active session with its handoff and worked minutes — write-once.
 * 409 if the session already ended.
 */
export async function POST(
  request: NextRequest,
  ctx: RouteContext<"/api/sessions/[id]/close">,
) {
  const denied = await requireSession(request);
  if (denied) return denied;

  const id = validate(sessionIdSchema, (await ctx.params).id);
  if (!id.ok) return id.response;

  const input = await readJson(request, closeSessionSchema);
  if (!input.ok) return input.response;

  const { actual_minutes, ...handoff } = input.data;
  try {
    const closed = await withDb((db) => closeSession(db, id.data, handoff, actual_minutes));
    return closed ? NextResponse.json(closed) : notFound("Session");
  } catch (error) {
    if (error instanceof SessionNotActiveError) {
      return NextResponse.json(
        { error: `Session is already ${error.status}`, status: error.status },
        { status: 409 },
      );
    }
    throw error;
  }
}
