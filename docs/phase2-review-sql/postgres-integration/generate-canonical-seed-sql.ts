import fs from 'node:fs';
import Module from 'node:module';
import path from 'node:path';

const repoRoot = path.resolve(__dirname, '..', '..', '..');
const srcRoot = path.join(repoRoot, 'src');

const moduleApi = Module as unknown as {
  _resolveFilename: (
    request: string,
    parent: unknown,
    isMain: boolean,
    options: unknown
  ) => string;
};
const origResolve = moduleApi._resolveFilename;
moduleApi._resolveFilename = function (request, parent, isMain, options) {
  if (typeof request === 'string' && request.startsWith('@/')) {
    request = path.join(srcRoot, request.slice(2));
  }
  return origResolve.call(this, request, parent, isMain, options);
};

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { buildSeededDatabase } = require(path.join(srcRoot, 'lib', 'serverDb.ts')) as {
  buildSeededDatabase: () => {
    version: number;
    revision?: number;
    updatedAt?: string;
    accounts: unknown[];
    students: unknown[];
  };
};

const seeded = buildSeededDatabase();
const outPath = process.argv[2];
if (!outPath) {
  console.error('Usage: generate-canonical-seed-sql.ts <output-sql-path>');
  process.exit(1);
}

const b64 = Buffer.from(JSON.stringify(seeded), 'utf8').toString('base64');
const sql = `-- Generated cleanly from canonical buildSeededDatabase() in src/lib/serverDb.ts
SELECT public.write_phoenix_state_if_revision(
  0,
  1,
  convert_from(decode('${b64}', 'base64'), 'UTF8')::jsonb,
  now()
);
`;

fs.writeFileSync(outPath, sql, 'utf8');
console.log(
  `[PG17] Generated canonical seed SQL (revision=${seeded.revision ?? 1}, accounts=${seeded.accounts.length}, students=${seeded.students.length}).`
);
