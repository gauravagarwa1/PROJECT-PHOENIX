import { readServerDb, subscribeToDbUpdates } from "@/lib/serverDb";

export const dynamic = "force-dynamic";

export async function GET() {
  const encoder = new TextEncoder();
  const initialDb = await readServerDb();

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
