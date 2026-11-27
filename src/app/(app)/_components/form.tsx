// Shared pieces for the client-side forms. Imported only by client
// components; no server imports, so safe in client bundles.

import { useRouter } from "next/navigation";
import { useTransition } from "react";

/**
 * Re-fetches the page's server data and runs `then` (e.g. closing a form)
 * in the SAME transition, so both land in one render. Without this the form
 * closes first and the new row appears a moment later — on a slow phone
 * connection that gap reads as "it didn't save". `pending` stays true until
 * the refreshed data is on screen.
 */
export function useRefresh() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  function refresh(then?: () => void) {
    startTransition(() => {
      router.refresh();
      then?.();
    });
  }
  return { refresh, pending };
}

export type Issue = { path: string; message: string };

export type SendResult =
  | { ok: true; data: unknown }
  | { ok: false; issues: Issue[]; error: string | null };

/**
 * Sends JSON to one of our API routes. A 400 comes back as per-field
 * `issues` (the API's validation shape); anything else as `error`.
 */
export async function sendJson(
  url: string,
  method: "POST" | "PATCH" | "DELETE",
  body?: unknown,
): Promise<SendResult> {
  try {
    const response = await fetch(url, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (response.status === 204) return { ok: true, data: null };
    const data = await response.json().catch(() => null);
    if (response.ok) return { ok: true, data };
    if (response.status === 400 && Array.isArray(data?.issues)) {
      return { ok: false, issues: data.issues, error: null };
    }
    return {
      ok: false,
      issues: [],
      error: data?.error ?? `Something went wrong (${response.status}).`,
    };
  } catch {
    return { ok: false, issues: [], error: "Couldn't reach the server. Try again." };
  }
}

/** Empty or whitespace-only text means "no value" for nullable fields. */
export function orNull(value: string): string | null {
  return value.trim() === "" ? null : value;
}

export const inputClass =
  "w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-base text-black outline-none focus:border-zinc-500 dark:border-zinc-700 dark:bg-black dark:text-white dark:focus:border-zinc-400";

export const primaryButton =
  "rounded-md bg-black px-4 py-2.5 font-medium text-white disabled:opacity-50 dark:bg-white dark:text-black";

export const secondaryButton =
  "rounded-md border border-zinc-300 px-4 py-2.5 font-medium dark:border-zinc-700";

export const muted = "text-sm text-zinc-600 dark:text-zinc-400";

export function FieldError({ issues, path }: { issues: Issue[]; path: string }) {
  const messages = issues.filter((issue) => issue.path === path);
  if (messages.length === 0) return null;
  return (
    <p className="text-sm text-red-600 dark:text-red-400">
      {messages.map((m) => m.message).join("; ")}
    </p>
  );
}

/** Errors not tied to a single field: top-level issues and request errors. */
export function FormError({ issues, error }: { issues: Issue[]; error: string | null }) {
  const general = issues.filter((issue) => issue.path === "");
  if (!error && general.length === 0) return null;
  return (
    <p className="text-sm text-red-600 dark:text-red-400">
      {[error, ...general.map((i) => i.message)].filter(Boolean).join("; ")}
    </p>
  );
}
