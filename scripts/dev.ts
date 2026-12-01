/**
 * `bun run dev` — where the development server will live.
 *
 * The engine's HTTP server and the UI both arrive with P2 and P6. Until then this prints what is wired, so the
 * documented command exists and never pretends a server is running.
 */

export const DEV_PLAN = [
  "Overture dev server",
  "",
  "  engine HTTP + WebSocket server  P2 (engine/src/api)",
  "  desktop UI                      P6 (web/)",
  "  phone PWA + landing             P14 (web/)",
  "  Cloudflare Worker (local)       P5, then: bun run server:dev",
  "",
  "Checks run today: bun run verify (lint, format, types, tests, e2e harness, guards).",
];

process.stdout.write(`${DEV_PLAN.join("\n")}\n`);
