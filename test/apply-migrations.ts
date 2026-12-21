import { applyD1Migrations, env } from "cloudflare:test";

// Runs before each test file; already-applied migrations are skipped.
// People first, as in production.
await applyD1Migrations(env.PEOPLE, env.TEST_PEOPLE_MIGRATIONS);
await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
