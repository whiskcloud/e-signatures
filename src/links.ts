// Signing links. A signer is not a Whisk user: their link is the proof that they received the
// request at their email address. The link carries the recipient's number and an HMAC of it
// under the app's own secret (made by the first migration), so links need no table of tokens,
// can be shown again to the sender at any time, and cannot be guessed or altered.
import { createHmac, timingSafeEqual } from "node:crypto";
import { baseUrl } from "./whisk.js";

const mac = (secret: string, recipientId: number) => createHmac("sha256", secret).update(`signer:${recipientId}`).digest("base64url").slice(0, 32);

export const tokenFor = (secret: string, recipientId: number) => `${recipientId}-${mac(secret, recipientId)}`;

// recipientFromToken answers the recipient id a token names, or 0 if the token is not genuine.
export const recipientFromToken = (secret: string, token: string): number => {
  const m = /^([1-9][0-9]{0,15})-([A-Za-z0-9_-]{32})$/.exec(token);
  if (!m || !secret) return 0;
  const id = Number(m[1]);
  const want = Buffer.from(mac(secret, id));
  const got = Buffer.from(m[2]);
  return want.length === got.length && timingSafeEqual(want, got) ? id : 0;
};

export const signingLink = (secret: string, recipientId: number) => `${baseUrl()}/s/${tokenFor(secret, recipientId)}`;

// The signed PDF's address for other systems (contract_pdf_url in the API and webhooks). It
// carries an expiry and an HMAC, so it works without a key and stops working after three days.
const PDF_DAYS = 3;
const pdfMac = (secret: string, contractId: string, exp: number) => createHmac("sha256", secret).update(`pdf:${contractId}:${exp}`).digest("base64url").slice(0, 32);

export const pdfLink = (secret: string, contractId: string, now: Date) => {
  const exp = Math.floor(now.getTime() / 1000) + PDF_DAYS * 86_400;
  return `${baseUrl()}/pdf/${contractId}.${exp}.${pdfMac(secret, contractId, exp)}`;
};

// contractFromPdfToken answers the contract id a PDF link names, or "" if it is not genuine or
// has expired.
export const contractFromPdfToken = (secret: string, token: string, now: Date): string => {
  const m = /^(c[a-z0-9]{12})\.(\d{10})\.([A-Za-z0-9_-]{32})$/.exec(token);
  if (!m || !secret || Number(m[2]) * 1000 < now.getTime()) return "";
  const want = Buffer.from(pdfMac(secret, m[1], Number(m[2])));
  const got = Buffer.from(m[3]);
  return want.length === got.length && timingSafeEqual(want, got) ? m[1] : "";
};
