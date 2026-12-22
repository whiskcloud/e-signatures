//purity:shell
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
import { assetFrom, errorPage, internalError, reference, wantsJson } from "./http.js";
import { notFound } from "./flows/answer.js";
import { reply, who } from "./web.js";
import { env, inngest, log } from "./whisk.js";

const app = new Hono();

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

app.get("/assets/app.css", (c) => {
  c.header("Cache-Control", "public, max-age=3600");
  return c.body(css, 200, { "content-type": "text/css; charset=utf-8" });
});
app.get("/assets/:file{[A-Za-z0-9._-]+\\.(js|woff2)}", async (c) => {
  const file = c.req.param("file");
  const asset = assetFrom(file);
  const bytes = await readFile(new URL(`./${asset.dir}/${file}`, import.meta.url)).catch(() => undefined);
  if (!bytes) return c.notFound();
  c.header("Cache-Control", asset.cache);
  return c.body(new Uint8Array(bytes), 200, { "content-type": asset.type });
});

const inngestHandler = inngestServe({ client: inngest, functions });
app.on(["GET", "POST", "PUT"], "/.whisk/inngest", (c) => inngestHandler(c));

apiRoutes(app);
demoRoutes(app);
contractRoutes(app);
templateRoutes(app);
signRoutes(app);
verifyRoutes(app);
settingsRoutes(app);

app.notFound((c) => reply(c, notFound(who(c))));

app.onError(async (err, c) => {
  log.error({ request_id: who(c).requestId, err: err.message, stack: err.stack }, "unhandled error");
  const ref = reference(who(c).requestId);
  const json = wantsJson(c.req.path, c.req.header("accept"), c.req.method);
  if (json) return c.json(internalError(ref), 500);
  return c.html(errorPage(ref), 500);
});

const server = nodeServe({ fetch: app.fetch, port: Number(env("PORT", "8080")), hostname: "0.0.0.0" }, (info) => log.info({ port: info.port }, "listening"));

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
