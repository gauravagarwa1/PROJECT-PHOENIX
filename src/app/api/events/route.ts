import { NextRequest, NextResponse } from "next/server";
import { requireAuthenticatedActor } from "@/lib/authorization";
import { subscribeToDbUpdates } from "@/lib/serverDb";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireAuthenticatedActor(req);
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  const encoder = new TextEncoder();
  const initialDb = auth.ctx.db;

  let cleanup: (() => void) | null = null;
  let keepalive: ReturnType<typeof setInterval> | null = null;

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
          if (keepalive) clearInterval(keepalive);
        }
      }, 20000);
    },
    cancel() {
      if (cleanup) cleanup();
      if (keepalive) clearInterval(keepalive);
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
