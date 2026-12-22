import type { ApiError } from "./whisk.js";

type Env = Readonly<Record<string, string | undefined>>;

export const appPath = (queueUrl: string, path: string) => queueUrl.replace(/\/events$/, "") + path;

export const apiRequest = (token: string, body: unknown) => ({
  method: body === undefined ? "GET" : "POST",
  headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
  body: body === undefined ? undefined : JSON.stringify(body),
});

export const apiFailure = (res: Readonly<{ ok: boolean; status: number }>, json: { error?: ApiError }) =>
  res.ok ? undefined : { message: json.error?.message ?? `Whisk API ${res.status}`, api: json.error };

export const hasQueue = (env: Env) => !!env.WHISK_QUEUE_URL && !!env.WHISK_SERVICE_TOKEN && !(env.WHISK_ENV ?? "").startsWith("preview:");
