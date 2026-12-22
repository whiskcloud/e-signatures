//purity:shell
import type { Context, Hono } from "hono";
import * as flow from "../flows/templates.js";
import { flash } from "../http.js";
import * as store from "../store.js";
import { BLANK_TEMPLATE } from "../templateform.js";
import { reply, who } from "../web.js";

const form = (c: Context) => () => c.req.parseBody();

export const templateRoutes = (app: Hono) => {
  app.get("/templates", async (c) => reply(c, await flow.listTemplates(store, who(c), flash(c))));
  app.get("/templates/new", (c) => reply(c, flow.blankTemplate(who(c), BLANK_TEMPLATE)));
  app.post("/templates/new", async (c) => reply(c, await flow.addTemplate(store, who(c), form(c))));
  app.get("/templates/:id", async (c) => reply(c, await flow.showTemplate(store, who(c), c.req.param("id"), flash(c))));
  app.post("/templates/:id", async (c) => reply(c, await flow.changeTemplate(store, who(c), c.req.param("id"), form(c))));
  app.post("/templates/:id/delete", async (c) => reply(c, await flow.removeTemplate(store, who(c), c.req.param("id"))));
};
