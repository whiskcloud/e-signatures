//purity:shell
import { Inngest } from "inngest";
import pino from "pino";

export const env = (name: string, fallback?: string): string => {
  const v = process.env[name] ?? fallback;
  if (v === undefined) throw new Error(`${name} is not set`);
  return v;
};

export const log = pino({ level: process.env.LOG_LEVEL ?? "info", base: { app: process.env.WHISK_APP_NAME } });

const appApi = (path: string) => env("WHISK_QUEUE_URL").replace(/\/events$/, "") + path;

export type ApiError = { code: string; message: string; fix?: string };

class WhiskApiError extends Error {
  constructor(
    message: string,
    readonly api?: ApiError,
  ) {
    super(message);
  }
}

export const whiskApi = async <T>(path: string, body?: unknown): Promise<T> => {
  const res = await fetch(appApi(path), {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${env("WHISK_SERVICE_TOKEN")}` },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await res.json().catch(() => ({}))) as { error?: ApiError };
  if (!res.ok) throw new WhiskApiError(json.error?.message ?? `Whisk API ${res.status}`, json.error);
  return json as T;
};

export const inngest = new Inngest({
  id: process.env.WHISK_APP_NAME ?? "sign",
  eventKey: process.env.WHISK_INNGEST_EVENT_KEY,
  signingKey: process.env.WHISK_INNGEST_SIGNING_KEY,
  baseUrl: process.env.WHISK_INNGEST_URL,
  isDev: process.env.WHISK_DEV === "1",
  logger: log,
});

export const queueAvailable = () => !!process.env.WHISK_QUEUE_URL && !!process.env.WHISK_SERVICE_TOKEN && !(process.env.WHISK_ENV ?? "").startsWith("preview:");

export const enqueue = async (name: string, data: unknown, dedupeKey?: string): Promise<void> => {
  const res = await fetch(env("WHISK_QUEUE_URL"), {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${env("WHISK_SERVICE_TOKEN")}` },
    body: JSON.stringify({ name, data, dedupe_key: dedupeKey }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`enqueue ${name}: ${res.status} ${await res.text()}`);
};

export const dispatch = async (name: string, data: Record<string, unknown>, dedupe: string, run: () => Promise<unknown>) => {
  const inline = () => void run().catch((err) => log.warn({ err: String(err), name }, "background work failed"));
  const queued = queueAvailable();
  if (!queued) return inline();
  try {
    await enqueue(name, data, dedupe);
  } catch (err) {
    log.warn({ err: String(err), name }, "queue refused the event; running it now");
    inline();
  }
};

export const baseUrl = () => (process.env.WHISK_PUBLIC_URL ?? `http://localhost:${process.env.PORT ?? 8080}`).replace(/\/$/, "");
