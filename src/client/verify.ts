// Verify a PDF: its SHA-256 is worked out here in the browser and looked up; the file is never
// sent anywhere.
import { $, el, icon } from "./lib.js";

type Answer = { match: false } | { match: true; title: string; status: string; completed: string | null; signers: { name: string; signed: string | null }[]; business: string };

const out = $("#verdict")!;
const drop = $("#vdrop")!;
const input = $<HTMLInputElement>("#vfile")!;

const verdict = (good: boolean, title: string, ...lines: (string | HTMLElement)[]) =>
  out.replaceChildren(el("div", { class: `verdict${good ? "" : " no"}` }, el("span", { class: "mark" }, icon(good ? "check" : "x")), el("div", {}, el("h2", {}, title), ...lines.map((l) => (typeof l === "string" ? el("p", { class: "muted", style: { margin: "0 0 4px" } }, l) : l)))));

const check = async (file: File) => {
  out.replaceChildren(el("p", { class: "muted" }, "Checking…"));
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  const sha = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  const res = await fetch(`/verify/${sha}`, { headers: { accept: "application/json" } }).catch(() => undefined);
  if (!res?.ok) return verdict(false, "Couldn't check right now", "Try again in a moment.");
  const a = (await res.json()) as Answer;
  const shaLine = el("p", { class: "mono muted", style: { marginTop: "10px" } }, sha);
  if (!a.match) return verdict(false, "No match", "This file wasn't signed here, or it has changed since it was signed.", shaLine);
  return verdict(true, `"${a.title}" is genuine`, `Signed by everyone${a.completed ? ` and completed ${a.completed}` : ""}. It hasn't changed since.`, ...a.signers.map((s) => `${s.name}${s.signed ? `, signed ${s.signed}` : ""}`), shaLine);
};

input.addEventListener("change", () => input.files?.[0] && check(input.files[0]));
["dragenter", "dragover"].forEach((t) => drop.addEventListener(t, (e) => (e.preventDefault(), drop.classList.add("over"))));
["dragleave", "drop"].forEach((t) => drop.addEventListener(t, () => drop.classList.remove("over")));
drop.addEventListener("drop", (e) => {
  e.preventDefault();
  const f = (e as DragEvent).dataTransfer?.files?.[0];
  if (f) void check(f);
});
