//purity:shell
import { $, el, icon } from "./lib.js";
import { completedLine, hex, signerLine, verdictLook } from "./words.js";

type Answer = { match: false } | { match: true; title: string; status: string; completed: string | null; signers: { name: string; signed: string | null }[]; business: string };

const out = $("#verdict")!;
const drop = $("#vdrop")!;
const input = $<HTMLInputElement>("#vfile")!;

const note = (line: string) => el("p", { class: "muted", style: { margin: "0 0 4px" } }, line);

const verdict = (good: boolean, title: string, ...lines: HTMLElement[]) => {
  const look = verdictLook(good);
  return out.replaceChildren(el("div", { class: look.box }, el("span", { class: "mark" }, icon(look.mark)), el("div", {}, el("h2", {}, title), ...lines)));
};

const check = async (file: File) => {
  out.replaceChildren(el("p", { class: "muted" }, "Checking…"));
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  const sha = hex(digest);
  const res = await fetch(`/verify/${sha}`, { headers: { accept: "application/json" } }).catch(() => undefined);
  if (!res?.ok) return verdict(false, "Couldn't check right now", note("Try again in a moment."));
  const a = (await res.json()) as Answer;
  const shaLine = el("p", { class: "mono muted", style: { "margin-top": "10px" } }, sha);
  if (!a.match) return verdict(false, "No match", note("This file wasn't signed here, or it has changed since it was signed."), shaLine);
  return verdict(true, `"${a.title}" is genuine`, note(completedLine(a.completed)), ...a.signers.map(signerLine).map(note), shaLine);
};

input.addEventListener("change", () => input.files?.[0] && check(input.files[0]));
["dragenter", "dragover"].forEach((t) => drop.addEventListener(t, (e) => (e.preventDefault(), drop.classList.add("over"))));
["dragleave", "drop"].forEach((t) => drop.addEventListener(t, () => drop.classList.remove("over")));
drop.addEventListener("drop", (e) => {
  e.preventDefault();
  const f = (e as DragEvent).dataTransfer?.files?.[0];
  if (f) void check(f);
});
