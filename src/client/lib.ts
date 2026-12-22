//purity:shell
import { attributeValue, challengeIn, kindIconName, matches, propKind, solution, type Challenge } from "./words.js";

const solve = async (c: Challenge) => {
  const enc = new TextEncoder();
  const max = c.maxnumber ?? 1_000_000;
  for (const n of Array(max + 1).keys()) {
    const found = matches(await crypto.subtle.digest("SHA-256", enc.encode(c.salt + n)), c.challenge);
    if (found) return btoa(solution(c, n));
  }
  throw new Error("Could not solve the challenge.");
};

export const send = async (url: string, init: RequestInit = {}): Promise<Response> => {
  const res = await fetch(url, { credentials: "same-origin", ...init });
  const forbidden = res.status === 403;
  if (!forbidden) return res;
  const body = await res.clone().json().catch(() => null);
  const challenge = challengeIn(body);
  if (!challenge) return res;
  const headers = new Headers([...new Headers(init.headers), ["X-Altcha", await solve(challenge)]]);
  return fetch(url, { credentials: "same-origin", ...init, headers });
};

export const sendJson = (url: string, method: string, data: unknown) =>
  send(url, { method, headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(data) });

export const errorText = async (res: Response) => {
  const body = await res.json().catch(() => null);
  return (body?.error?.message as string | undefined) ?? `Something went wrong (${res.status}). Try again.`;
};

export const $ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel);
export const $$ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => Array.from(root.querySelectorAll<T>(sel));

const isAbsent = (v: unknown): v is null | undefined | false => v === undefined || v === null || v === false;

const setStyle = (node: HTMLElement, style: Readonly<Record<string, string>>) => Object.entries(style).forEach(([property, value]) => node.style.setProperty(property, value));

const setProp = (node: HTMLElement, key: string, value: unknown) =>
  ({
    style: () => setStyle(node, value as Record<string, string>),
    listener: () => node.addEventListener(key.slice(2), value as EventListener),
    attribute: () => node.setAttribute(key, attributeValue(value)),
  })[propKind(key, value)]();

export const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: (Node | string | null | undefined | false)[]) => {
  const node = document.createElement(tag);
  Object.entries(props)
    .filter(([, v]) => !isAbsent(v))
    .forEach(([k, v]) => setProp(node, k, v));
  node.append(...children.filter((c): c is Node | string => !isAbsent(c)));
  return node;
};

export const data = <T>(id: string): T => JSON.parse(document.getElementById(id)!.textContent!) as T;

export const toast = (text: string) => {
  document.querySelector(".toast")?.remove();
  const t = el("div", { class: "toast", role: "status" }, text);
  document.body.append(t);
  setTimeout(() => t.remove(), 2600);
};

const PATHS = {
  sign: '<path d="M3 17c3-5 5-9 7-9 3 0-3 9 0 9 2 0 3-3 5-3 1.5 0 1 3 3 3h3"/><path d="M3 21h18"/>',
  initials: '<path d="M5 18V6M5 6l4 0M9 18l3-12 3 12M10 14h4"/><path d="M19 6v12"/>',
  date: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  name: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  text: '<path d="M5 6V4h14v2M12 4v16M9 20h6"/>',
  checkbox: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 12.5l2.5 2.5L16 9.5"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  right: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/>',
} as const;
export type IconName = keyof typeof PATHS;
export const icon = (name: IconName): Element => {
  const xml = `<svg xmlns="http://www.w3.org/2000/svg" class="icon" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name]}</svg>`;
  return new DOMParser().parseFromString(xml, "image/svg+xml").documentElement;
};
export const kindIcon = (k: string) => icon(kindIconName<IconName>(k, PATHS));

export const SIGNER_COLORS = ["#e85d2a", "#2f6fdf", "#1f9d6b", "#9b4fd8", "#d4a017", "#d6407a", "#14919b", "#6b7280"] as const;
export const colorOf = (position: number) => SIGNER_COLORS[(Math.max(1, position) - 1) % SIGNER_COLORS.length];
