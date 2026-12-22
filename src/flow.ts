//purity:shell
import { demoOn } from "./demo.js";
import { putFile, signedKey } from "./files.js";
import * as flow from "./flows/lifecycle.js";
import { postJson } from "./outbound.js";
import { contractPdf } from "./pdf.js";
import * as store from "./store.js";
import { baseUrl, dispatch, log, whiskApi } from "./whisk.js";

export const lifecycleIo: flow.LifecycleIo = {
  ...store,
  demo: demoOn,
  dispatch: (name, data, dedupe, run) => dispatch(name, data, dedupe, run),
  whiskApi,
  post: (url, headers, body, timeoutMs) => postJson(url, headers, body, timeoutMs),
  putFile,
  signedKey,
  contractPdf,
  all: (items) => Promise.all(items),
  settingsContractSigners: (id) => Promise.all([store.settings(), store.contractById(id), store.signers(id)]),
  settingsSignersEvents: (id) => Promise.all([store.settings(), store.signers(id), store.events(id)]),
  baseUrl,
  now: () => new Date(),
  logError: (detail, message) => log.error(detail, message),
};

const bound =
  <A extends unknown[], R>(run: (io: flow.LifecycleIo, ...args: A) => R) =>
  (...args: A) =>
    run(lifecycleIo, ...args);

export const email = bound(flow.email);
export const sendEmailNow = bound(flow.sendEmailNow);
export const emit = bound(flow.emit);
export const deliverWebhookNow = bound(flow.deliverWebhookNow);
export const saveContract = bound(flow.saveContract);
export const sendContract = bound(flow.sendContract);
export const resend = bound(flow.resend);
export const viewed = bound(flow.viewed);
export const afterSigning = bound(flow.afterSigning);
export const finishContract = bound(flow.finishContract);
export const declined = bound(flow.declined);
export const withdraw = bound(flow.withdraw);
export const daily = (now = new Date()) => flow.daily(lifecycleIo, now);
