import { serve as nodeServe } from "@hono/node-server";
import { Hono } from "hono";
import { serve as inngestServe } from "inngest/hono";
import { readFile } from "node:fs/promises";
import { sql } from "./db.js";
import { demoRoutes } from "./demo.js";
import { functions } from "./functions.js";
import { apiRoutes } from "./api.js";
import { contractRoutes } from "./routes/contracts.js";
import { settingsRoutes } from "./routes/settings.js";
import { signRoutes } from "./routes/sign.js";
import { templateRoutes } from "./routes/templates.js";
import { verifyRoutes } from "./routes/verify.js";
import { css } from "./views/styles.js";
import { notFound, who } from "./web.js";
import { env, inngest, log } from "./whisk.js";

const app = new Hono();

// Every request: one JSON log line with the request id.
app.use("*", async (c, next) => {
  const started = Date.now();
  await next();
  const id = who(c);
  log.info({ request_id: id.requestId, method: c.req.method, path: c.req.path, status: c.res.status, audience: id.audience, ms: Date.now() - started }, "request");
});

app.get("/health", async (c) => {
  try {
    await sql`select 1`;
    return c.json({ ok: true });
  } catch (err) {
    return c.json({ ok: false, error: String(err) }, 503);
  }
});

// Static files: the stylesheet, the page scripts (built from src/client) and the fonts (OFL),
// so pages make no requests to anyone else.
app.get("/assets/app.css", (c) => {
  c.header("Cache-Control", "public, max-age=3600");
  return c.body(css, 200, { "content-type": "text/css; charset=utf-8" });
});
const types: Readonly<Record<string, string>> = { js: "text/javascript; charset=utf-8", woff2: "font/woff2" };
app.get("/assets/:file{[A-Za-z0-9._-]+\\.(js|woff2)}", async (c) => {
  const file = c.req.param("file");
  const dir = file.endsWith(".woff2") ? "fonts" : "public";
  const bytes = await readFile(new URL(`./${dir}/${file}`, import.meta.url)).catch(() => undefined);
  if (!bytes) return c.notFound();
  c.header("Cache-Control", file.endsWith(".woff2") ? "public, max-age=31536000, immutable" : "public, max-age=3600");
  return c.body(new Uint8Array(bytes), 200, { "content-type": types[file.split(".").pop()!] ?? "application/octet-stream" });
});

// Function runs arrive here from the platform with the service identity.
const inngestHandler = inngestServe({ client: inngest, functions });
app.on(["GET", "POST", "PUT"], "/.whisk/inngest", (c) => inngestHandler(c));

apiRoutes(app);
demoRoutes(app);
contractRoutes(app);
templateRoutes(app);
signRoutes(app);
verifyRoutes(app);
settingsRoutes(app);

app.notFound((c) => notFound(c));

app.onError(async (err, c) => {
  log.error({ request_id: who(c).requestId, err: err.message, stack: err.stack }, "unhandled error");
  const ref = who(c).requestId.replace(/[^A-Za-z0-9_-]/g, "") || "none";
  if (c.req.path.startsWith("/api/") || c.req.header("accept")?.includes("application/json") || c.req.method !== "GET")
    return c.json({ error: { code: "INTERNAL", message: "Something went wrong.", fix: `Try again. If it keeps happening, quote ${ref}.` } }, 500);
  return c.html(
    `<!doctype html><title>Something went wrong</title><body style="font-family:system-ui;max-width:36rem;margin:4rem auto;padding:0 1rem"><h1>Something went wrong</h1><p>Try again in a moment. If it keeps happening, quote this reference: ${ref}.</p><p><a href="/">Back to contracts</a></p></body>`,
    500,
  );
});

const server = nodeServe({ fetch: app.fetch, port: Number(env("PORT", "8080")), hostname: "0.0.0.0" }, (info) => log.info({ port: info.port }, "listening"));

// SIGTERM: stop accepting, finish in-flight requests, close the pool, exit within the grace period.
const shutdown = () => {
  log.info("shutting down");
  server.close(async () => {
    await sql.end({ timeout: 5 });
    process.exit(0);
  });
  setTimeout(() => process.exit(1), (Number(process.env.WHISK_STOP_GRACE ?? 28) - 2) * 1000).unref();
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
