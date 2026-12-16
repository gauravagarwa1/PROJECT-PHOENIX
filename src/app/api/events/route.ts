import { NextRequest } from "next/server";
import { requireAuthenticatedActor } from "@/lib/authorization";
import { subscribeToDbUpdates } from "@/lib/serverDb";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireAuthenticatedActor(req);
  if (!auth.ok) {
    return auth.response;
  }

  const encoder = new TextEncoder();
  const initialDb = auth.ctx.db;

  let cleanup: (() => void) | null = null;
  let keepalive: ReturnType<typeof setInterval> | null = null;
  let maxLifetimeTimer: ReturnType<typeof setTimeout> | null = null;

  const stopTimers = () => {
    if (cleanup) {
      cleanup();
      cleanup = null;
    }
    if (keepalive) {
      clearInterval(keepalive);
      keepalive = null;
    }
    if (maxLifetimeTimer) {
      clearTimeout(maxLifetimeTimer);
      maxLifetimeTimer = null;
    }
  };

  const stream = new ReadableStream({
    start(controller) {
      const sendEvent = (event: string, data: unknown) => {
        try {
          controller.enqueue(
            encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
          );
        } catch {
          // Stream closed
        }
      };

      sendEvent("connected", {
        revision: initialDb.revision ?? 1,
        updatedAt: initialDb.updatedAt,
      });

      cleanup = subscribeToDbUpdates((info) => {
        sendEvent("db-updated", info);
      });

      keepalive = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(": keepalive\n\n"));
        } catch {
          stopTimers();
        }
      }, 20000);

      // Close cleanly before Vercel's 300s function limit so EventSource reconnects without timeout errors
      maxLifetimeTimer = setTimeout(() => {
        stopTimers();
        try {
          controller.close();
        } catch {
          // Already closed
        }
      }, 240_000);
    },
    cancel() {
      stopTimers();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
