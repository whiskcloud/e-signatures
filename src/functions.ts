// Background functions. Step names match workflows/*.graph.yaml.
import { demoFunctions } from "./demo.js";
import { daily, deliverWebhookNow, finishContract, sendEmailNow } from "./flow.js";
import * as store from "./store.js";
import { inngest } from "./whisk.js";

type Failure = { event: { data: { event: { data: Record<string, unknown> } } }; error: Error };

export const sendEmail = inngest.createFunction(
  {
    id: "send-email",
    triggers: [{ event: "email.send" }],
    retries: 4,
    throttle: { limit: 60, period: "1m" },
    onFailure: async ({ event, error }: Failure) => {
      await store.markEmail(Number(event.data.event.data.email_id), "failed", error.message);
    },
  },
  async ({ event, step }) => step.run("send", () => sendEmailNow(Number(event.data.email_id), false)),
);

// Each webhook delivery is retried with backoff until the receiver answers 2xx; after the last
// try it is marked failed.
export const deliverWebhook = inngest.createFunction(
  {
    id: "deliver-webhook",
    triggers: [{ event: "webhook.deliver" }],
    retries: 6,
    concurrency: { limit: 5 },
    onFailure: async ({ event }: Failure) => {
      await store.failDelivery(Number(event.data.event.data.delivery_id));
    },
  },
  async ({ event, step }) => step.run("post", () => deliverWebhookNow(Number(event.data.delivery_id))),
);

// The signed PDF is made here once the last signer signs, then everyone gets their copy.
export const finish = inngest.createFunction(
  { id: "finish-contract", triggers: [{ event: "contract.finish" }], retries: 5, concurrency: { limit: 2 } },
  async ({ event, step }) => step.run("make-signed-pdf", () => finishContract(String(event.data.contract_id))),
);

// Every morning: expire overdue contracts and remind people whose turn it is.
export const reminders = inngest.createFunction({ id: "reminders", triggers: [{ cron: "0 9 * * *" }] }, async ({ step }) => step.run("remind-and-expire", () => daily()));

export const functions = [sendEmail, deliverWebhook, finish, reminders, ...demoFunctions()];
