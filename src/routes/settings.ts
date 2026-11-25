// Settings: the business's name and color, where replies go, expiry, reminders, time zone, the
// webhook address and secret, and API keys. Every staff member can read them; owners and admins
// change them.
import type { Context, Hono } from "hono";
import { demoOn } from "../demo.js";
import { isColor, isEmail, isHttpsUrl } from "../model.js";
import * as store from "../store.js";
import { settingsPage } from "../views/pages.js";
import { flash, intIn, notFound, render, text, who } from "../web.js";
import { baseUrl, isAdmin, isStaff } from "../whisk.js";

const validZone = (z: string) => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: z });
    return true;
  } catch {
    return false;
  }
};

const show = async (c: Context, o: { s?: store.Settings; errors?: readonly string[]; newKey?: string; status?: 200 | 400 | 403 } = {}) => {
  const [s, keys, deliveries] = await Promise.all([o.s ? Promise.resolve(o.s) : store.settings(), store.apiKeys(), store.recentDeliveries()]);
  return render(c, "Settings", settingsPage(s, { canEdit: isAdmin(who(c)), flash: flash(c), errors: o.errors, keys, newKey: o.newKey, deliveries, base: baseUrl(), demo: demoOn() }), {
    nav: "settings",
    status: o.status,
  });
};

export const settingsRoutes = (app: Hono) => {
  app.get("/settings", (c) => (isStaff(who(c)) ? show(c) : notFound(c)));

  app.post("/settings", async (c) => {
    if (!isStaff(who(c))) return notFound(c);
    if (!isAdmin(who(c))) return show(c, { status: 403 });
    const s = await store.settings();
    const b = await c.req.parseBody();
    const next = {
      business_name: text(b.business_name, 80),
      accent: text(b.accent, 7),
      reply_to: text(b.reply_to, 254).toLowerCase(),
      time_zone: text(b.time_zone, 60),
      expiry_days: intIn(b.expiry_days, 0, 365, s.expiry_days),
      reminder_days: intIn(b.reminder_days, 0, 30, s.reminder_days),
      webhook_url: text(b.webhook_url, 500),
    };
    const errors = [
      ...(next.business_name ? [] : ["Give the business a name."]),
      ...(isColor(next.accent) ? [] : ["Pick a color."]),
      ...(next.reply_to === "" || isEmail(next.reply_to) ? [] : ["Replies need a valid email address."]),
      ...(validZone(next.time_zone) ? [] : ["Pick a time zone from the list."]),
      ...(next.webhook_url === "" || isHttpsUrl(next.webhook_url) ? [] : ["The webhook URL must start with https://."]),
    ];
    if (errors.length) return show(c, { s: { ...s, ...next }, errors, status: 400 });
    await store.saveSettings(next);
    return c.redirect("/settings?ok=saved", 303);
  });

  // A new key is shown once, on the page that answers this request, and never again.
  app.post("/settings/keys", async (c) => {
    const id = who(c);
    if (!isStaff(id)) return notFound(c);
    if (!isAdmin(id)) return show(c, { status: 403 });
    const label = text((await c.req.parseBody()).label, 60);
    if (!label) return show(c, { errors: ["Give the key a name."], status: 400 });
    const key = await store.makeKey(label, id.email || id.userId || "");
    c.header("Cache-Control", "no-store");
    return show(c, { newKey: key });
  });

  app.post("/settings/keys/:id/revoke", async (c) => {
    if (!isStaff(who(c))) return notFound(c);
    if (!isAdmin(who(c))) return show(c, { status: 403 });
    await store.revokeKey(Number(c.req.param("id")) || 0);
    return c.redirect("/settings?ok=key#api", 303);
  });

  app.post("/settings/webhook-secret", async (c) => {
    if (!isStaff(who(c))) return notFound(c);
    if (!isAdmin(who(c))) return show(c, { status: 403 });
    await store.newWebhookSecret();
    return c.redirect("/settings?ok=secret#webhooks", 303);
  });
};
