import { NextResponse, type NextRequest } from "next/server";

import { withDb } from "@/db";
import { requireSession } from "@/lib/auth";
import { notFound, validate } from "@/lib/http";
import { SessionNotActiveError } from "@/lib/memory";
import { abandonSession, sessionIdSchema } from "@/lib/sessions";

/**
 * Abandons an active session that was never worked: no handoff, zero
 * minutes. No body. 409 if the session already ended.
 */
export async function POST(
  request: NextRequest,
  ctx: RouteContext<"/api/sessions/[id]/abandon">,
) {
  const denied = await requireSession(request);
  if (denied) return denied;

  const id = validate(sessionIdSchema, (await ctx.params).id);
  if (!id.ok) return id.response;

  try {
    const abandoned = await withDb((db) => abandonSession(db, id.data));
    return abandoned ? NextResponse.json(abandoned) : notFound("Session");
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
