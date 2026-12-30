# Handa

Handa (Tagalog for "ready", and for the food prepared for a celebration) is a small, private food planner for family parties. Everyone invited adds dish ideas per course and takes the ones they will make, so the whole family sees who brings what.

## How it works

- The admin adds people, creates a party (date, time, theme) and ticks who is invited.
- Every person has one permanent personal link. Opening it once on a device logs them in for all their parties; there are no accounts or passwords.
- Each course is a card. Guests add dish ideas to it (an idea is not a promise) and take the dishes they will make. A dish can have several cooks, and empty spots stay visible until someone takes them.
- Before the party a lock time passes: after it nobody can back out or change their own ideas, but open dishes can still be taken until the party starts. The admin can change anything at any time, and can add ideas and take dishes for people who never use their link.
- Ten themes for a party, from a banana leaf to a Filipino Christmas, each with its own art and typeface. Times are shown in Europe/Brussels.
- Someone who is not logged in gets a front page that shows every party theme while they scroll (for everyone at `/about`), with screens of the app made from invented data (`npm run front-screens`).
- People with a kitchen pick one of six looks for its pages, each for themselves.
- The typefaces are under the SIL Open Font License (`public/fonts`). The painting in “Still life” is by Osias Beert the Elder, from the National Gallery of Art, Washington (public domain).
- Nothing is sent to third parties: no analytics, fonts or other outside requests. Search engines are asked not to index the site.

## Stack

- One [Cloudflare Worker](https://developers.cloudflare.com/workers/) with static assets: a React + TypeScript single-page app built with Vite, and a [Hono](https://hono.dev/) API, deployed together.
- Two [D1](https://developers.cloudflare.com/d1/) (SQLite) databases with plain SQL migrations: `PEOPLE` for people and logins, kept free of anything app-specific so other family apps can share it, and `DB` for parties, dishes and claims.
- [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/policies/access/) in front of the admin area, with the Worker verifying the Access JWT as well.
- Vitest running inside the Workers runtime.

## Project layout

```
src/client/          React app
src/worker/          Hono API and Worker entry point
src/shared/          Types and party rules shared by client and Worker
migrations-people/   D1 migrations for the PEOPLE database
migrations/          D1 migrations for the DB database
public/              Static files, including _headers
test/                Tests that run in the Workers runtime
```

## Local development

Requirements: Node.js 22 or newer.

```sh
npm install
cp .dev.vars.example .dev.vars   # local-only settings
npm run db:migrate:local         # apply both migration sets to local D1
npm run dev                      # app and API on http://localhost:5174
```

With `ENVIRONMENT=development` in `.dev.vars`, the admin API skips the Cloudflare Access check. That bypass never applies anywhere else. Local D1 data lives in `.wrangler/` and never touches the real databases.

| Script | What it does |
|---|---|
| `npm run dev` | Vite dev server with the Worker and local D1 |
| `npm run check` | Lint, typecheck, tests and production build (what CI runs) |
| `npm test` | Tests only |
| `npm run build` | Production build into `dist/` |
| `npm run typegen` | Regenerate `worker-configuration.d.ts` after changing `wrangler.jsonc` |
| `npm run db:migrate:local` | Apply both migration sets locally, `PEOPLE` first |
| `npm run shots` | Screenshots of the main pages at desktop and phone width, with made-up data (needs `npm run dev` running and Microsoft Edge installed) |

## Tests

`npm test` runs every test inside the Workers runtime against fresh local D1 databases: the API and its permission rules for every party phase, personal links and logins, the admin Access check, security headers, theme colour contrast, and the client helpers.

## Deployment

GitHub Actions runs `npm run check` on every push and pull request. On a push to `main`, once the checks pass, the deploy job applies pending migrations (`PEOPLE` first, then `DB`), builds, and runs `wrangler deploy`. It needs the repository secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`, and skips itself when they are not set. Migrations must stay additive: they run against live data.

The Worker needs two secrets, set once after the first deploy: `ADMIN_EMAILS` (comma-separated) and `LINK_SECRET` (a random value of at least 32 characters; personal links are derived from it, so changing it breaks every link).

```sh
npx wrangler secret put ADMIN_EMAILS
npx wrangler secret put LINK_SECRET
```

Logging in with Google is optional and stays off until both `GOOGLE_CLIENT_ID` (a var in `wrangler.jsonc`) and the secret `GOOGLE_CLIENT_SECRET` are set. Someone can connect a Google account only from their personal link; after that the link no longer works, and "New link" on the admin page disconnects Google again. Only Google's account id and the email address are stored. The flow runs on the server (authorization code with PKCE); no Google script is loaded on any page. Locally the dev server is fixed to port 5174, so the redirect address `http://localhost:5174/auth/google/callback` matches the one registered with Google.

```sh
npx wrangler secret put GOOGLE_CLIENT_SECRET
```

Party emails only reach addresses that their owners confirmed at Cloudflare. With `CLOUDFLARE_ACCOUNT_ID` (a var) and the secret `EMAIL_ADDRESSES_TOKEN` set, Handa adds the address when someone connects Google, and Cloudflare emails them the confirmation link. The API token needs only the permission "Email Routing Addresses: Edit". Handa never changes or deletes an address in that list. Without the token, add addresses in the Cloudflare dashboard.

```sh
npx wrangler secret put EMAIL_ADDRESSES_TOKEN
```

## License

[MIT](LICENSE)
