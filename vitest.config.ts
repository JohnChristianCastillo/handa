import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// Tests run inside the Workers runtime with both local D1 databases from
// wrangler.jsonc. Bindings below replace .dev.vars, so tests always run in
// production mode.
export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        bindings: {
          ENVIRONMENT: "production",
          SITE_URL: "https://handa.test",
          ADMIN_EMAILS: "admin@example.com",
          ACCESS_TEAM_DOMAIN: "test-team.cloudflareaccess.com",
          ACCESS_AUD: "test-aud",
          LINK_SECRET: "test-link-secret-that-is-only-used-in-tests",
          GOOGLE_CLIENT_ID: "test-google-client-id",
          GOOGLE_CLIENT_SECRET: "test-google-client-secret",
          TEST_PEOPLE_MIGRATIONS: await readD1Migrations("./migrations-people"),
          TEST_MIGRATIONS: await readD1Migrations("./migrations"),
        },
      },
    })),
  ],
  test: {
    include: ["test/**/*.test.ts"],
    setupFiles: ["./test/apply-migrations.ts"],
    // One file at a time: storage is shared, and some tests rely on the single
    // "This is me" person staying as they set it.
    fileParallelism: false,
    // Theme tests read the client CSS through `?raw`; Vitest stubs CSS otherwise.
    css: { include: [/\/src\/client\/.+\.css/] },
  },
});
