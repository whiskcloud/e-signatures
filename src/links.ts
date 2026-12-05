import { createHmac, timingSafeEqual } from "node:crypto";
import { baseUrl } from "./whisk.js";

const mac = (secret: string, recipientId: number) => createHmac("sha256", secret).update(`signer:${recipientId}`).digest("base64url").slice(0, 32);

export const tokenFor = (secret: string, recipientId: number) => `${recipientId}-${mac(secret, recipientId)}`;

export const recipientFromToken = (secret: string, token: string): number => {
  const m = /^([1-9][0-9]{0,15})-([A-Za-z0-9_-]{32})$/.exec(token);
  if (!m || !secret) return 0;
  const id = Number(m[1]);
  const want = Buffer.from(mac(secret, id));
  const got = Buffer.from(m[2]);
  return want.length === got.length && timingSafeEqual(want, got) ? id : 0;
};

export const signingLink = (secret: string, recipientId: number) => `${baseUrl()}/s/${tokenFor(secret, recipientId)}`;

const PDF_DAYS = 3;
const pdfMac = (secret: string, contractId: string, exp: number) => createHmac("sha256", secret).update(`pdf:${contractId}:${exp}`).digest("base64url").slice(0, 32);

export const pdfLink = (secret: string, contractId: string, now: Date) => {
  const exp = Math.floor(now.getTime() / 1000) + PDF_DAYS * 86_400;
  return `${baseUrl()}/pdf/${contractId}.${exp}.${pdfMac(secret, contractId, exp)}`;
};

export const contractFromPdfToken = (secret: string, token: string, now: Date): string => {
  const m = /^(c[a-z0-9]{12})\.(\d{10})\.([A-Za-z0-9_-]{32})$/.exec(token);
  if (!m || !secret || Number(m[2]) * 1000 < now.getTime()) return "";
  const want = Buffer.from(pdfMac(secret, m[1], Number(m[2])));
  const got = Buffer.from(m[3]);
  return want.length === got.length && timingSafeEqual(want, got) ? m[1] : "";
};
