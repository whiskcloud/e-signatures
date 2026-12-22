//purity:shell
import type { Hono } from "hono";
import { sql } from "./db.js";
import { seed } from "./seed.js";
import { inngest } from "./whisk.js";

export const demoOn = process.env.DEMO === "1";

export const demoRoutes = (app: Hono) => {
  app.post("/demo/start", (c) => {
    if (!demoOn) return c.notFound();
    c.header("Set-Cookie", "guest=1; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=86400");
    return c.redirect("/", 303);
  });
  app.get("/demo/leave", (c) => {
    if (!demoOn) return c.notFound();
    c.header("Set-Cookie", "guest=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0");
    return c.redirect("/", 303);
  });
};

export const resetDemo = async () => {
  await sql`truncate deliveries, emails, events, signers, contracts, templates, api_keys restart identity cascade`;
  await sql`update settings set business_name = 'Mitchell Studio', accent = '#e85d2a', reply_to = '', expiry_days = 30, reminder_days = 3, time_zone = default, webhook_url = '', seeded = true where id = 1`;
  await seed("demo-guest");
};

const demoReset = inngest.createFunction({ id: "demo-reset", triggers: [{ cron: "0 3 * * *" }] }, async ({ step }) => step.run("reset", resetDemo));

export const demoFunctions = () => (demoOn ? [demoReset] : []);
