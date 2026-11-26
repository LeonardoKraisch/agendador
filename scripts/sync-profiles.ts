/**
 * Valida os perfis em profiles/*.json e grava (ou atualiza) cada um no banco.
 * Uso: DATABASE_URL=... node --experimental-strip-types scripts/sync-profiles.ts
 */
import { readdirSync, readFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import { parseProfile } from "../src/core/profile.ts";
import { createDb } from "../src/infra/postgres.ts";
import { businesses } from "../src/infra/db/schema.ts";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("Defina DATABASE_URL");
const db = createDb(url);
const dir = new URL("../profiles/", import.meta.url);

for (const file of readdirSync(dir).filter((f) => f.endsWith(".json"))) {
  const profile = parseProfile(JSON.parse(readFileSync(new URL(file, dir), "utf8")));
  await db
    .insert(businesses)
    .values({ id: profile.id, profile })
    .onConflictDoUpdate({ target: businesses.id, set: { profile, updatedAt: sql`now()` } });
  console.log(`ok: ${profile.id}`);
}
