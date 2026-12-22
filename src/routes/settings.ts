//purity:shell
import type { Context, Hono } from "hono";
import { demoOn } from "../demo.js";
import { flash, text } from "../http.js";
import { isAdmin, isStaff } from "../identity.js";
import { settingsErrors, settingsFrom } from "../settingsform.js";
import * as store from "../store.js";
import { settingsPage } from "../views/pages.js";
import { notFound, render, who } from "../web.js";
import { baseUrl } from "../whisk.js";

const show = async (c: Context, o: { s?: store.Settings; errors?: readonly string[]; newKey?: string; status?: 200 | 400 | 403 } = {}) => {
  const [s, keys, deliveries] = await Promise.all([o.s ? Promise.resolve(o.s) : store.settings(), store.apiKeys(), store.recentDeliveries()]);
  return render(c, "Settings", settingsPage(s, { canEdit: isAdmin(who(c)), flash: flash(c), errors: o.errors, keys, newKey: o.newKey, deliveries, base: baseUrl(), demo: demoOn }), {
    nav: "settings",
    status: o.status,
  });
};

export const settingsRoutes = (app: Hono) => {
  app.get("/settings", (c) => {
    const staff = isStaff(who(c));
    return staff ? show(c) : notFound(c);
  });

  app.post("/settings", async (c) => {
    const staff = isStaff(who(c));
    if (!staff) return notFound(c);
    const admin = isAdmin(who(c));
    if (!admin) return show(c, { status: 403 });
    const s = await store.settings();
    const b = await c.req.parseBody();
    const next = settingsFrom(b, s);
    const errors = settingsErrors(next);
    if (errors.length) return show(c, { s: { ...s, ...next }, errors, status: 400 });
    await store.saveSettings(next);
    return c.redirect("/settings?ok=saved", 303);
  });

  app.post("/settings/keys", async (c) => {
    const id = who(c);
    const staff = isStaff(id);
    if (!staff) return notFound(c);
    const admin = isAdmin(id);
    if (!admin) return show(c, { status: 403 });
    const label = text((await c.req.parseBody()).label, 60);
    if (!label) return show(c, { errors: ["Give the key a name."], status: 400 });
    const key = await store.makeKey(label, id.email || id.userId || "");
    c.header("Cache-Control", "no-store");
    return show(c, { newKey: key });
  });

  app.post("/settings/keys/:id/revoke", async (c) => {
    const staff = isStaff(who(c));
    if (!staff) return notFound(c);
    const admin = isAdmin(who(c));
    if (!admin) return show(c, { status: 403 });
    await store.revokeKey(Number(c.req.param("id")) || 0);
    return c.redirect("/settings?ok=key#api", 303);
  });

  app.post("/settings/webhook-secret", async (c) => {
    const staff = isStaff(who(c));
    if (!staff) return notFound(c);
    const admin = isAdmin(who(c));
    if (!admin) return show(c, { status: 403 });
    await store.newWebhookSecret();
    return c.redirect("/settings?ok=secret#webhooks", 303);
  });
};
