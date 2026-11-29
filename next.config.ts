import type { NextConfig } from "next";

/**
 * The backend is the superpaper-api Worker (workers/api). These paths are
 * forwarded to it, so the app, MCP and OAuth all keep living at the app's
 * origin, and OAuth tokens stay bound to `${APP_ORIGIN}/mcp`.
 */
const API_PATHS = [
  "/api/:path*",
  "/mcp",
  "/oauth/register",
  "/oauth/token",
  "/oauth/revoke",
  "/.well-known/:path*",
];

const nextConfig: NextConfig = {
  allowedDevOrigins: ["127.0.0.1"],
  async rewrites() {
    const origin = process.env.API_ORIGIN?.trim().replace(/\/+$/, "");
    if (!origin) return [];
    return {
      // Before pages, so the Worker answers these even where a page exists.
      beforeFiles: API_PATHS.map((source) => ({
        source,
        destination: `${origin}${source}`,
      })),
      afterFiles: [],
      fallback: [],
    };
  },
  async headers() {
    return [
      {
        // No page is meant to be embedded. Refusing frames stops another site
        // from overlaying the OAuth consent or account screens and tricking
        // a signed-in person into clicking them.
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "X-Frame-Options", value: "DENY" },
        ],
      },
    ];
  },
};

export default nextConfig;
