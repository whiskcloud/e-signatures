import { intIn, text } from "./http.js";
import { isColor, isEmail, isHttpsUrl } from "./model.js";
import type { Settings } from "./store.js";

const zoneOr = (z: string, saved: string) => {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: z }) && z;
  } catch {
    return saved;
  }
};

export const settingsFrom = (b: Readonly<Record<string, unknown>>, s: Settings) => ({
  business_name: text(b.business_name, 80),
  accent: text(b.accent, 7),
  reply_to: text(b.reply_to, 254).toLowerCase(),
  time_zone: zoneOr(text(b.time_zone, 60), s.time_zone),
  expiry_days: intIn(b.expiry_days, 0, 365, s.expiry_days),
  reminder_days: intIn(b.reminder_days, 0, 30, s.reminder_days),
  webhook_url: text(b.webhook_url, 500),
});

export const settingsErrors = (next: ReturnType<typeof settingsFrom>): readonly string[] => [
  ...(next.business_name ? [] : ["Give the business a name."]),
  ...(isColor(next.accent) ? [] : ["Pick a color."]),
  ...(next.reply_to === "" || isEmail(next.reply_to) ? [] : ["Replies need a valid email address."]),
  ...(next.webhook_url === "" || isHttpsUrl(next.webhook_url) ? [] : ["The webhook URL must start with https://."]),
];
