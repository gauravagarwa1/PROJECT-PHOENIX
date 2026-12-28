import { writeFile } from "node:fs/promises";
async function main(): Promise<void> {
  const { buildSeededDatabase } = await import("../../../src/lib/serverDb");
  const database = buildSeededDatabase();
  if (database.revision !== 1) {
    throw new Error("Canonical seed revision must start at 1.");
  }
  if (!Array.isArray(database.students) || !Array.isArray(database.projects)) {
    throw new Error("Canonical seed is missing required student/project collections.");
  }
  if (!Array.isArray(database.auditLogs) || database.auditLogs.length !== 0) {
    throw new Error("Canonical server seed must start with an empty audit log.");
  }

  const output = process.argv[2];
  if (!output) throw new Error("Pass an output file path.");
  await writeFile(output, JSON.stringify(database), {
    encoding: "utf8",
    mode: 0o600,
  });
}

main().catch((error: unknown) => {
  console.error(
    error instanceof Error ? error.message : "Canonical seed generation failed."
  );
  process.exitCode = 1;
});
