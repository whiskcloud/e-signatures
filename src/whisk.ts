// The Whisk conventions this app uses: identity from the platform headers, JSON logs with the
// request id, the Inngest client, the queue and calls to the Whisk API with the service token.
import { Inngest } from "inngest";
import pino from "pino";

export const env = (name: string, fallback?: string): string => {
  const v = process.env[name] ?? fallback;
  if (v === undefined) throw new Error(`${name} is not set`);
  return v;
};

export const log = pino({ level: process.env.LOG_LEVEL ?? "info", base: { app: process.env.WHISK_APP_NAME } });

// Only the X-Whisk-* headers say who the caller is; the platform strips any copy from outside.
export type Identity = Readonly<{
  audience: "anonymous" | "team" | "customer" | "service";
  userId?: string;
  email?: string;
  name?: string;
  groups: readonly string[];
  roles: readonly string[];
  requestId: string;
}>;

const list = (v: string | undefined) => (v ?? "").split(",").filter(Boolean);

export const identity = (h: (name: string) => string | undefined): Identity => ({
  audience: (h("x-whisk-audience") as Identity["audience"]) ?? "anonymous",
  userId: h("x-whisk-user-id"),
  email: h("x-whisk-email"),
  name: h("x-whisk-name"),
  groups: list(h("x-whisk-groups")),
  roles: list(h("x-whisk-roles")),
  requestId: h("x-whisk-request-id") ?? "",
});

export const hasRole = (id: Identity, ...roles: string[]) => roles.some((r) => id.roles.includes(r));

// Who may do what. Senders are the business's own Whisk team: every team member sees every
// document, so a colleague can pick one up. Changing a document (sending, voiding, deleting) is
// for whoever made it and the business's owners and admins. Settings are for owners and admins.
// Signers are never Whisk users: they arrive with a signed link (see links.ts).
export const isStaff = (id: Identity) => id.audience === "team" && !!id.userId;
export const isAdmin = (id: Identity) => isStaff(id) && hasRole(id, "owner", "admin");
export const canChange = (id: Identity, ownerId: string) => isStaff(id) && (ownerId === id.userId || isAdmin(id));

// The API origin and the app's path on it come from WHISK_QUEUE_URL
// (https://api.whisk.run/v1/orgs/<org>/apps/<app>/events).
const appApi = (path: string) => env("WHISK_QUEUE_URL").replace(/\/events$/, "") + path;

export type ApiError = { code: string; message: string; fix?: string };

// whiskApi calls the Whisk API as this app. The service token rotates daily, so it is read
// from the environment on every call.
export const whiskApi = async <T>(path: string, body?: unknown): Promise<T> => {
  const res = await fetch(appApi(path), {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${env("WHISK_SERVICE_TOKEN")}` },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await res.json().catch(() => ({}))) as { error?: ApiError };
  if (!res.ok) throw Object.assign(new Error(json.error?.message ?? `Whisk API ${res.status}`), { api: json.error });
  return json as T;
};

// The Inngest client. The platform delivers function runs to /.whisk/inngest and signs them with
// WHISK_INNGEST_SIGNING_KEY. Event names are plain: the platform keeps each app's events apart.
export const inngest = new Inngest({
  id: process.env.WHISK_APP_NAME ?? "sign",
  eventKey: process.env.WHISK_INNGEST_EVENT_KEY,
  signingKey: process.env.WHISK_INNGEST_SIGNING_KEY,
  baseUrl: process.env.WHISK_INNGEST_URL,
  isDev: process.env.WHISK_DEV === "1",
  logger: log,
});

// queueAvailable is false outside Whisk (a plain local run) and in previews, which run no
// functions; there the work runs in the background of the request instead.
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

// dispatch hands work to the queue, so it retries and never holds up a page. Where no queue
// runs, or the queue refuses, the work runs once in the background.
export const dispatch = async (name: string, data: Record<string, unknown>, dedupe: string, run: () => Promise<unknown>) => {
  const inline = () => void run().catch((err) => log.warn({ err: String(err), name }, "background work failed"));
  if (!queueAvailable()) return inline();
  try {
    await enqueue(name, data, dedupe);
  } catch (err) {
    log.warn({ err: String(err), name }, "queue refused the event; running it now");
    inline();
  }
};

export const baseUrl = () => (process.env.WHISK_PUBLIC_URL ?? `http://localhost:${process.env.PORT ?? 8080}`).replace(/\/$/, "");
