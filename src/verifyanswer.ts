import { formatWhen, type Contract, type Signer } from "./model.js";
import type { Settings } from "./store.js";

export const isSha256 = (sha: string) => /^[0-9a-f]{64}$/.test(sha);

export const verifyAnswer = (k: Contract, s: Settings, signers: readonly Signer[]) => ({
  match: true,
  title: k.title,
  status: k.status,
  completed: k.signed_at ? formatWhen(k.signed_at, s.time_zone) : null,
  signers: signers.map((r) => ({ name: r.name, signed: r.signed_at ? formatWhen(r.signed_at, s.time_zone) : null })),
  business: s.business_name,
});
