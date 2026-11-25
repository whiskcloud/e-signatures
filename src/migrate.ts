// Runs before traffic switches to a new deploy (migrate in whisk.yaml). The platform takes a
// snapshot first and restores it if this exits non-zero. Each file in migrations/ runs once, in
// name order. A new install also gets the secrets that sign its signing links and webhooks.
import { randomBytes } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { sql } from "./db.js";

await sql`create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())`;
const done = new Set((await sql<{ name: string }[]>`select name from schema_migrations`).map((r) => r.name));
const files = (await readdir("migrations")).filter((f) => f.endsWith(".sql")).sort();
for (const f of files.filter((f) => !done.has(f))) {
  const text = await readFile(`migrations/${f}`, "utf8");
  await sql.begin(async (tx) => {
    await tx.unsafe(text);
    await tx`insert into schema_migrations (name) values (${f})`;
  });
  console.log(`applied ${f}`);
}
await sql`update settings set secret = ${randomBytes(32).toString("base64url")} where id = 1 and secret = ''`;
await sql`update settings set webhook_secret = ${`whsec_${randomBytes(24).toString("base64url")}`} where id = 1 and webhook_secret = ''`;
await sql.end();
