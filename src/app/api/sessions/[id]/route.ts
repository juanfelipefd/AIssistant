import { NextResponse, type NextRequest } from "next/server";

import { withDb } from "@/db";
import { requireSession } from "@/lib/auth";
import { notFound, validate } from "@/lib/http";
import { getSession, sessionIdSchema } from "@/lib/sessions";

// No DELETE: a session ends by close or abandon, and stays as history.

/** Session detail with its messages, oldest first. */
export async function GET(
  request: NextRequest,
  ctx: RouteContext<"/api/sessions/[id]">,
) {
  const denied = await requireSession(request);
  if (denied) return denied;

  const id = validate(sessionIdSchema, (await ctx.params).id);
  if (!id.ok) return id.response;

  const session = await withDb((db) => getSession(db, id.data));
  return session ? NextResponse.json(session) : notFound("Session");
}
