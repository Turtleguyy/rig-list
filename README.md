# Rig List

A phone-first app for shopping for a fifth wheel together: a shared list of rigs, AI research with a source for every value, per-person loan math, and tape measurements that save even with no signal.

- **Why:** [BRIEF.md](BRIEF.md)
- **What:** [SPEC.md](SPEC.md) (the source of truth, built in slices)

## Stack

Next.js (App Router) · TypeScript · Tailwind · Supabase (Auth, Postgres + RLS, Realtime, Storage) · Claude API · Vercel

## Run locally

```bash
cp .env.example .env.local   # fill in the values
npm install
npm run dev
```

Open http://localhost:3000. To try it on a phone on the same Wi-Fi, use your computer's LAN address.

## Tests

```bash
npm test            # unit tests, no network
npm run test:db     # RLS and data tests against the Supabase project in .env.local
npm run test:e2e    # builds the app, then drives it in Chrome at iPhone size
```

`test:db` and `test:e2e` create throwaway users and lists in the real project and delete them afterwards. Both need `SUPABASE_SECRET_KEY` in `.env.local`.

`test:e2e` needs Google Chrome installed (or set `E2E_CHROME_PATH` to another Chromium). It fails if any check fails or if the server logs an error. Options:

- `npm run test:e2e -- --no-build` reuses the last build.
- `npm run test:e2e -- regressions` runs only scenarios whose file name contains "regressions".

Screenshots go to `test-results/e2e/` (gitignored).

## Private data

This repo is public. `import/`, `reference/` and every `.env*` file except `.env.example` are gitignored and must never be committed. See "Public repo" in SPEC.md.
