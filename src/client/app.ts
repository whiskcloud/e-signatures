//purity:shell
import { $, $$, errorText, send, toast } from "./lib.js";
import { isRefusal } from "./words.js";

const isPost = (method: string) => method.toLowerCase() === "post";

document.addEventListener("submit", async (e) => {
  const form = e.target as HTMLFormElement;
  const posting = isPost(form.method);
  if (!posting) return;
  e.preventDefault();
  const ask = form.dataset.confirm;
  const agreed = !ask || confirm(ask);
  if (!agreed) return;
  const button = ((e as SubmitEvent).submitter as HTMLButtonElement | null) ?? form.querySelector<HTMLButtonElement>("button[type=submit], button:not([type])");
  button?.classList.add("busy");
  try {
    const body = new URLSearchParams(new FormData(form, (e as SubmitEvent).submitter) as unknown as Record<string, string>);
    const res = await send(form.action, { method: "POST", body, headers: { "content-type": "application/x-www-form-urlencoded" } });
    if (res.redirected) return void location.assign(res.url);
    const refused = isRefusal(res.ok, res.headers.get("content-type"));
    if (refused) {
      button?.classList.remove("busy");
      return toast(await errorText(res));
    }
    const page = new DOMParser().parseFromString(await res.text(), "text/html");
    document.head.querySelector("title")?.replaceChildren(page.title);
    document.body.replaceWith(document.adoptNode(page.body));
    scrollTo(0, 0);
  } catch {
    button?.classList.remove("busy");
    toast("Couldn't reach the server. Try again.");
  }
});

document.addEventListener("click", async (e) => {
  const b = (e.target as Element).closest<HTMLElement>("[data-copy]");
  if (!b) return;
  await navigator.clipboard.writeText(b.dataset.copy!).catch(() => prompt("Copy", b.dataset.copy!));
  toast("Copied");
  if (b.dataset.log) void send(b.dataset.log, { method: "POST", headers: { accept: "application/json" } });
});

document.addEventListener("click", (e) => $$<HTMLDetailsElement>("details.menu[open]").forEach((d) => !d.contains(e.target as Node) && d.removeAttribute("open")));

const refresh = $<HTMLElement>("[data-refresh]");
if (refresh) setTimeout(() => location.reload(), Number(refresh.dataset.refresh) * 1000);
