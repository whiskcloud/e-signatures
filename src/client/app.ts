// Runs on every page: forms are sent through `send` (so the platform's challenge is solved on
// the live demo), with an optional confirm; copy buttons; pages that wait
// for the signed PDF refresh themselves.
import { $, $$, errorText, send, toast } from "./lib.js";

// Forms post with fetch and then go where the server sends them. Without JavaScript they post
// as ordinary forms.
document.addEventListener("submit", async (e) => {
  const form = e.target as HTMLFormElement;
  if (form.method.toLowerCase() !== "post") return;
  e.preventDefault();
  const ask = form.dataset.confirm;
  if (ask && !confirm(ask)) return;
  const button = ((e as SubmitEvent).submitter as HTMLButtonElement | null) ?? form.querySelector<HTMLButtonElement>("button[type=submit], button:not([type])");
  button?.classList.add("busy");
  try {
    const body = new URLSearchParams(new FormData(form, (e as SubmitEvent).submitter) as unknown as Record<string, string>);
    const res = await send(form.action, { method: "POST", body, headers: { "content-type": "application/x-www-form-urlencoded" } });
    if (res.redirected) return void location.assign(res.url);
    if (!res.ok && res.headers.get("content-type")?.includes("json")) {
      button?.classList.remove("busy");
      return toast(await errorText(res));
    }
    // Anything else is the page again with a message on it: show it in place.
    const page = new DOMParser().parseFromString(await res.text(), "text/html");
    document.title = page.title;
    document.body.replaceWith(document.adoptNode(page.body));
    scrollTo(0, 0);
  } catch {
    button?.classList.remove("busy");
    toast("Couldn't reach the server. Try again.");
  }
});

// Copy a signing link, and note in the trail that it was shared by hand.
document.addEventListener("click", async (e) => {
  const b = (e.target as Element).closest<HTMLElement>("[data-copy]");
  if (!b) return;
  await navigator.clipboard.writeText(b.dataset.copy!).catch(() => prompt("Copy", b.dataset.copy!));
  toast("Copied");
  if (b.dataset.log) void send(b.dataset.log, { method: "POST", headers: { accept: "application/json" } });
});

// Close an open menu when clicking elsewhere.
document.addEventListener("click", (e) => $$<HTMLDetailsElement>("details.menu[open]").forEach((d) => !d.contains(e.target as Node) && d.removeAttribute("open")));

// Waiting for the signed PDF: refresh until it is ready.
const refresh = $<HTMLElement>("[data-refresh]");
if (refresh) setTimeout(() => location.reload(), Number(refresh.dataset.refresh) * 1000);
