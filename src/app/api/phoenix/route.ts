import { NextRequest, NextResponse } from "next/server";
import fs from "fs/promises";
import path from "path";
import { createSeedDatabase } from "@/data/seedDatabase";
import { PhoenixDatabase } from "@/types/phoenix";

export const dynamic = "force-dynamic";

const DATA_DIR = path.join(process.env.VERCEL ? "/tmp" : process.cwd(), ".phoenix-data");
const DB_FILE = path.join(DATA_DIR, "db.json");

async function readServerDb(): Promise<PhoenixDatabase> {
  try {
    const raw = await fs.readFile(DB_FILE, "utf-8");
    const parsed = JSON.parse(raw) as Partial<PhoenixDatabase>;
    if (
      typeof parsed.version === "number" &&
      Array.isArray(parsed.students) &&
      Array.isArray(parsed.projects)
    ) {
      return parsed as PhoenixDatabase;
    }
  } catch {
    // Initialize on first request or recover cleanly
  }
  const seeded = createSeedDatabase();
  await writeServerDb(seeded);
  return seeded;
}

async function writeServerDb(db: PhoenixDatabase): Promise<void> {
  try {
    await fs.mkdir(DATA_DIR, { recursive: true });
    await fs.writeFile(DB_FILE, JSON.stringify(db, null, 2), "utf-8");
  } catch {
    // Graceful no-op in read-only serverless environments
  }
}

export async function GET() {
  const db = await readServerDb();
  return NextResponse.json({ ok: true, db });
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { action?: string; db?: PhoenixDatabase };
    if (body.action === "reset") {
      const fresh = createSeedDatabase();
      await writeServerDb(fresh);
      return NextResponse.json({ ok: true, db: fresh });
    }
    if (
      body.db &&
      typeof body.db.version === "number" &&
      Array.isArray(body.db.students) &&
      Array.isArray(body.db.projects)
    ) {
      await writeServerDb(body.db);
      return NextResponse.json({ ok: true });
    }
    return NextResponse.json(
      { ok: false, error: "Invalid PhoenixDatabase payload" },
      { status: 400 }
    );
  } catch {
    return NextResponse.json(
      { ok: false, error: "Malformed JSON request" },
      { status: 400 }
    );
  }
}
