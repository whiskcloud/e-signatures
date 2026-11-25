// Demo mode, for the public live demo only (demo/whisk.yaml sets DEMO=1). Everything about it
// is in this file, so a copy of the app can delete it without touching anything else.
//
// - Anonymous visitors see a landing card with a "Look around" button. It sets a `guest`
//   cookie, and from then on the visitor is a guest member of the team (demoIdentity).
// - Emails and webhooks are recorded and never sent (flow.ts asks demoOn). The guest is an admin,
//   so they can try Settings and make API keys; everything resets each night.
// - Every night at 3 am New York time, demo-reset empties the tables and puts the samples back.
//
// Without DEMO=1 the routes answer 404 and the cookie is ignored.
import type { Hono } from "hono";
import { html } from "hono/html";
import { sql } from "./db.js";
import { seed } from "./seed.js";
import { icon } from "./views/icons.js";
import { inngest, type Identity } from "./whisk.js";

export const demoOn = () => process.env.DEMO === "1";

const GUEST: Identity = { audience: "team", userId: "demo-guest", email: "guest@example.com", name: "Guest", roles: ["admin"], groups: [], requestId: "" };

const hasGuestCookie = (cookie: string | undefined) => /(?:^|;\s*)guest=1(?:;|$)/.test(cookie ?? "");

// demoIdentity: a real signed-in team member always wins; otherwise, in the demo, the guest
// cookie makes the visitor the guest.
export const demoIdentity = (id: Identity, cookie: string | undefined): Identity =>
  !demoOn() || id.audience === "team" || !hasGuestCookie(cookie) ? id : { ...GUEST, requestId: id.requestId };

export const landing = () => html`<section class="landing">
  <div class="sig-art">Signed.</div>
  <h1>Send it, sign it, done.</h1>
  <p class="lead">Write the agreement once, fill in the blanks and send it. People read it and tap to sign on their phone. Or send it from your own app through the API.</p>
  <form method="post" action="/demo/start"><button class="btn primary big" type="submit">Look around ${icon.right}</button></form>
</section>`;

export const demoRoutes = (app: Hono) => {
  app.post("/demo/start", (c) => {
    if (!demoOn()) return c.notFound();
    c.header("Set-Cookie", "guest=1; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=86400");
    return c.redirect("/", 303);
  });
  app.get("/demo/leave", (c) => {
    if (!demoOn()) return c.notFound();
    c.header("Set-Cookie", "guest=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0");
    return c.redirect("/", 303);
  });
};

// resetDemo empties every table the app writes and adds the samples again. It never picks rows
// by name: it empties the tables whole.
export const resetDemo = async () => {
  await sql`truncate deliveries, emails, events, signers, contracts, templates, api_keys restart identity cascade`;
  // The samples are Mitchell Studio's, so the demo is too, whatever a visitor changed it to.
  await sql`update settings set business_name = 'Mitchell Studio', accent = '#e85d2a', reply_to = '', expiry_days = 30, reminder_days = 3, time_zone = default, webhook_url = '', seeded = true where id = 1`;
  await seed("demo-guest");
};

const demoReset = inngest.createFunction({ id: "demo-reset", triggers: [{ cron: "0 3 * * *" }] }, async ({ step }) => step.run("reset", resetDemo));

export const demoFunctions = () => (demoOn() ? [demoReset] : []);
