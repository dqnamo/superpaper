# Tasks: an example app on Superpaper

A small task list built with [`@dqnamo/superpaper-react`](../../packages/react). It
reads and writes the `tasks` in your Superpaper workspace, works offline, and
updates live.

```bash
pnpm install
pnpm --filter @dqnamo/superpaper-react build
pnpm --filter superpaper-example-tasks dev
```

It uses superpaper.app by default. To use a local Superpaper, run `pnpm dev`
and `pnpm dev:api` at the repo root, then copy `.env.example` to `.env.local`
here.
