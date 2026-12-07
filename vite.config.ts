import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/** Paths the superpaper-api Worker answers; in development, `pnpm dev:api`. */
const API_PATHS = [
  "/api",
  "/mcp",
  "/oauth/register",
  "/oauth/token",
  "/oauth/revoke",
  "/.well-known",
  "/admin",
  "/health",
];

const api = process.env.API_ORIGIN ?? "http://localhost:8787";

/** As public/_headers sets in production: no page may be framed. */
const headers = {
  "Content-Security-Policy": "frame-ancestors 'none'",
  "X-Frame-Options": "DENY",
};

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { "@": fileURLToPath(new URL(".", import.meta.url)) },
  },
  preview: { headers },
  server: {
    port: 3000,
    headers,
    // In production the Worker serves the app, so everything shares one
    // origin. Here Vite serves the app and forwards the Worker's paths.
    proxy: {
      ...Object.fromEntries(
        API_PATHS.map((path) => [path, { target: api, changeOrigin: false }]),
      ),
      "/sync": { target: api, ws: true },
    },
  },
  build: { outDir: "dist", sourcemap: true },
});
