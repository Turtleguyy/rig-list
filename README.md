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

## Private data

This repo is public. `import/`, `reference/` and every `.env*` file except `.env.example` are gitignored and must never be committed. See "Public repo" in SPEC.md.
