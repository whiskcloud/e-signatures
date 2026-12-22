//purity:shell
import type { Context, Hono } from "hono";
import { demoOn } from "../demo.js";
import * as flow from "../flows/settings.js";
import { flash, idParam } from "../http.js";
import * as store from "../store.js";
import { reply, who } from "../web.js";
import { baseUrl } from "../whisk.js";

const io = (c: Context): flow.SettingsIo => ({
  ...store,
  show: async (o) => {
    const [s, keys, deliveries] = await Promise.all([o.s ? Promise.resolve(o.s) : store.settings(), store.apiKeys(), store.recentDeliveries()]);
    return flow.settingsAnswer({ ...o, s, keys, deliveries, id: who(c), flash: flash(c), base: baseUrl(), demo: demoOn });
  },
});

const form = (c: Context) => () => c.req.parseBody();

export const settingsRoutes = (app: Hono) => {
  app.get("/settings", async (c) => reply(c, await flow.viewSettings(io(c), who(c))));
  app.post("/settings", async (c) => reply(c, await flow.saveSettings(io(c), who(c), form(c))));
  app.post("/settings/keys", async (c) => reply(c, await flow.addKey(io(c), who(c), form(c), () => c.header("Cache-Control", "no-store"))));
  app.post("/settings/keys/:id/revoke", async (c) => reply(c, await flow.revokeKey(io(c), who(c), idParam(c))));
  app.post("/settings/webhook-secret", async (c) => reply(c, await flow.newSecret(io(c), who(c))));
};
