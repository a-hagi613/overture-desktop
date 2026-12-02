/**
 * `bun run scripts/perf-benchmark.ts` — the measurement behind issue #68's numbers.
 *
 * It seeds the ~500-job / ~100-card database from `perf-seed.ts`, starts the real loopback engine server, and
 * records p50/p95 latency and payload size for the routes the app opens after onboarding, plus the events socket's
 * fan-out. No AI, no network, no real application.
 *
 * The CI guard lives in `tests/logic/perf-routes.test.ts`; this script prints the fuller report a PR quotes.
 */

import { startEngineServer } from "../engine/src/api/server.ts";
import type { EngineServerHandle } from "../engine/src/api/server.ts";
import type { EventStreamMessage } from "@overture/shared/api";
import { createPerfHarness, PERF_CARDS, PERF_JOBS } from "./perf-seed.ts";

const TOKEN = "perf-token-0123456789-abcdefghijklmnopqrstuvwxyz";
const SAMPLES = 30;
const WARMUPS = 5;

interface Sample {
  path: string;
  status: number;
  bytes: number;
  milliseconds: number;
}

interface RouteReport {
  path: string;
  p50: number;
  p95: number;
  mean: number;
  bytes: number;
  status: number;
}

function percentile(sorted: readonly number[], fraction: number): number {
  if (sorted.length === 0) {
    return 0;
  }

  const index = Math.min(
    sorted.length - 1,
    Math.ceil(sorted.length * fraction) - 1,
  );

  return sorted[index] ?? 0;
}

async function request(
  server: EngineServerHandle,
  path: string,
): Promise<Sample> {
  const started = performance.now();

  const response = await fetch(`${server.url}${path}`, {
    headers: { authorization: `Bearer ${TOKEN}` },
  });

  const body = await response.arrayBuffer();

  return {
    path,
    status: response.status,
    bytes: body.byteLength,
    milliseconds: performance.now() - started,
  };
}

function summarize(samples: readonly Sample[]): RouteReport {
  const times = samples
    .map((sample) => sample.milliseconds)
    .toSorted((left, right) => left - right);

  const [first] = samples;

  return {
    path: first?.path ?? "",
    status: first?.status ?? 0,
    bytes: first?.bytes ?? 0,
    p50: percentile(times, 0.5),
    p95: percentile(times, 0.95),
    mean:
      times.reduce((total, value) => total + value, 0) /
      Math.max(times.length, 1),
  };
}

async function measureRoute(
  server: EngineServerHandle,
  path: string,
): Promise<RouteReport> {
  await Promise.all(
    Array.from({ length: WARMUPS }, async () => {
      await request(server, path);
    }),
  );

  const samples: Sample[] = [];

  const collect = async (index: number): Promise<void> => {
    if (index >= SAMPLES) {
      return;
    }

    samples.push(await request(server, path));

    await collect(index + 1);
  };

  await collect(0);

  return summarize(samples);
}

/** One connected events client, with its first frame (`today`) already awaited from connect time. */
interface EventsClient {
  socket: WebSocket;
  firstFrame: Promise<void>;
}

async function openEventsClient(
  server: EngineServerHandle,
): Promise<EventsClient> {
  return await new Promise((resolve, reject) => {
    const socket = new WebSocket(
      `${server.url.replace(/^http/u, "ws")}/api/v1/events?token=${encodeURIComponent(TOKEN)}`,
    );

    const firstFrame = Promise.withResolvers<undefined>();

    // Attach before `open`: the engine sends today's summary immediately after the upgrade.
    socket.addEventListener("message", () => firstFrame.resolve(undefined), {
      once: true,
    });
    socket.addEventListener(
      "open",
      () => resolve({ socket, firstFrame: firstFrame.promise }),
      {
        once: true,
      },
    );
    socket.addEventListener(
      "error",
      () => reject(new Error("the events socket was refused")),
      { once: true },
    );
  });
}

interface FanOutReport {
  sockets: number;
  events: number;
  deliveries: number;
  milliseconds: number;
  deliveriesPerSecond: number;
}

async function measureFanOut(
  server: EngineServerHandle,
  bus: { publish: (message: EventStreamMessage) => void },
): Promise<FanOutReport> {
  const sockets = 20;
  const events = 50;
  let clients: EventsClient[] = [];

  try {
    clients = await Promise.all(
      Array.from({ length: sockets }, async () => {
        const client = await openEventsClient(server);

        return client;
      }),
    );

    // Each socket's first frame is today's summary; wait for all of them so the count below is event-only.
    const firstFrames = clients.map(async (client) => {
      await client.firstFrame;
    });

    await Promise.all(firstFrames);

    let remaining = sockets * events;
    let resolveAll: (() => void) | null = null;

    const allReceived = new Promise<void>((resolve) => {
      resolveAll = resolve;
    });

    const onMessage = (): void => {
      remaining -= 1;

      if (remaining === 0) {
        resolveAll?.();
      }
    };

    for (const client of clients) {
      client.socket.addEventListener("message", onMessage);
    }

    const started = performance.now();

    for (let index = 0; index < events; index += 1) {
      bus.publish({
        type: "application.state",
        applicationId: `app_perf_${String(index)}`,
        from: "ready",
        to: "approved",
        at: "2026-12-01T10:00:00.000Z",
      });
    }

    await allReceived;

    const milliseconds = performance.now() - started;

    return {
      sockets,
      events,
      deliveries: sockets * events,
      milliseconds,
      deliveriesPerSecond: (sockets * events) / (milliseconds / 1000),
    };
  } finally {
    for (const client of clients) {
      client.socket.close();
    }
  }
}

function format(milliseconds: number): string {
  return `${milliseconds.toFixed(2)} ms`;
}

function formatBytes(bytes: number): string {
  return bytes < 1024
    ? `${String(bytes)} B`
    : `${(bytes / 1024).toFixed(1)} KiB`;
}

async function main(): Promise<void> {
  const harness = createPerfHarness();

  const server = startEngineServer({
    database: harness.database,
    applications: harness.applications,
    store: harness.store,
    health: harness.health,
    logger: harness.logger,
    clock: harness.clock,
    version: "0.1.0",
    security: { token: TOKEN, allowedOrigins: [] },
    bus: harness.bus,
    vault: harness.vault,
  });

  try {
    const ready = harness.applications.list("ready");
    const detailId = ready[0]?.id ?? "app_missing";

    const routes = [
      "/api/v1/health",
      "/api/v1/today",
      "/api/v1/applications",
      "/api/v1/applications?state=ready",
      "/api/v1/applications?state=needs_you",
      `/api/v1/applications/${detailId}`,
      "/api/v1/search-profiles",
      "/api/v1/settings",
      "/api/v1/question-bank",
    ];

    const reports: RouteReport[] = [];

    const measureRoutes = async (index: number): Promise<void> => {
      const route = routes[index];

      if (route === undefined) {
        return;
      }

      reports.push(await measureRoute(server, route));

      await measureRoutes(index + 1);
    };

    await measureRoutes(0);

    const fanOut = await measureFanOut(server, harness.bus);

    process.stdout.write(
      `perf: ${String(PERF_JOBS)} jobs, ${String(PERF_CARDS)} cards, ${String(SAMPLES)} samples per route\n\n`,
    );
    process.stdout.write(
      "route                                        p50        p95        mean       payload  status\n",
    );

    for (const report of reports) {
      process.stdout.write(
        `${report.path.padEnd(44)} ${format(report.p50).padStart(10)} ${format(report.p95).padStart(10)} ${format(report.mean).padStart(10)} ${formatBytes(report.bytes).padStart(10)} ${String(report.status).padStart(6)}\n`,
      );
    }

    process.stdout.write(
      `\nevents fan-out: ${String(fanOut.sockets)} sockets × ${String(fanOut.events)} events = ${String(fanOut.deliveries)} deliveries in ${format(fanOut.milliseconds)} (${fanOut.deliveriesPerSecond.toFixed(0)}/s)\n`,
    );
  } finally {
    await server.stop();
    harness.close();
  }
}

await main();
