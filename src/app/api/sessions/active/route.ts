import { NextResponse, type NextRequest } from "next/server";

import { withDb } from "@/db";
import { requireSession } from "@/lib/auth";
import { validate } from "@/lib/http";
import { activeSessionQuerySchema, getActiveSession } from "@/lib/sessions";

/** ?kind=track|open → the active session of that kind, or null (200 either way). */
export async function GET(request: NextRequest) {
  const denied = await requireSession(request);
  if (denied) return denied;

  const query = validate(
    activeSessionQuerySchema,
    Object.fromEntries(request.nextUrl.searchParams),
  );
  if (!query.ok) return query.response;

  const session = await withDb((db) => getActiveSession(db, query.data.kind));
  return NextResponse.json(session);
}
