# Superpaper

- The web app is Vite + React with React Router (`src/routes.tsx`, pages in
  `src/pages`, shared UI in `components/`, shared logic in `lib/`).
- The `superpaper-api` Worker (`workers/api`) serves the API, MCP, OAuth,
  sync and the built app (`dist/`) at one origin. See README.md.
- Check with `pnpm check`, `pnpm typecheck`, `pnpm typecheck:api`,
  `pnpm test`, `pnpm test:api` and `pnpm test:e2e`.
