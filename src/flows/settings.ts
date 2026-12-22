import { text } from "../http.js";
import { isAdmin, isStaff, type Identity } from "../identity.js";
import type * as store from "../store.js";
import { settingsErrors, settingsFrom } from "../settingsform.js";
import { settingsPage } from "../views/pages.js";
import { notFound, page, to, type Answer, type PageOptions } from "./answer.js";

export type Shown = { s?: store.Settings; errors?: readonly string[]; newKey?: string; status?: PageOptions["status"] };

export type SettingsIo = Pick<typeof store, "makeKey" | "newWebhookSecret" | "revokeKey" | "saveSettings" | "settings"> & {
  show: (o: Shown) => Promise<Answer>;
};

type Form = () => Promise<Record<string, unknown>>;

export const settingsAnswer = (
  p: Shown & { id: Identity; s: store.Settings; keys: readonly store.ApiKey[]; deliveries: readonly store.Delivery[]; flash: string | undefined; base: string; demo: boolean },
) =>
  page(
    "Settings",
    settingsPage(p.s, { canEdit: isAdmin(p.id), flash: p.flash, errors: p.errors, keys: p.keys, newKey: p.newKey, deliveries: p.deliveries, base: p.base, demo: p.demo }),
    { nav: "settings", status: p.status },
  );

export const viewSettings = (io: SettingsIo, id: Identity): Promise<Answer> => (isStaff(id) ? io.show({}) : Promise.resolve(notFound(id)));

const asAdmin = (io: SettingsIo, id: Identity, act: () => Promise<Answer>): Promise<Answer> => {
  if (!isStaff(id)) return Promise.resolve(notFound(id));
  return isAdmin(id) ? act() : io.show({ status: 403 });
};

export const saveSettings = (io: SettingsIo, id: Identity, form: Form) =>
  asAdmin(io, id, () =>
    io.settings().then((s) =>
      form().then((b) => {
        const next = settingsFrom(b, s);
        const errors = settingsErrors(next);
        if (errors.length) return io.show({ s: { ...s, ...next }, errors, status: 400 });
        return io.saveSettings(next).then(() => to("/settings?ok=saved"));
      }),
    ),
  );

export const addKey = (io: SettingsIo, id: Identity, form: Form, noStore: () => void) =>
  asAdmin(io, id, () =>
    form().then((b) => {
      const label = text(b.label, 60);
      if (!label) return io.show({ errors: ["Give the key a name."], status: 400 });
      return io.makeKey(label, id.email || id.userId || "").then((key) => {
        noStore();
        return io.show({ newKey: key });
      });
    }),
  );

export const revokeKey = (io: SettingsIo, id: Identity, keyId: number) => asAdmin(io, id, () => io.revokeKey(keyId).then(() => to("/settings?ok=key#api")));

export const newSecret = (io: SettingsIo, id: Identity) => asAdmin(io, id, () => io.newWebhookSecret().then(() => to("/settings?ok=secret#webhooks")));
