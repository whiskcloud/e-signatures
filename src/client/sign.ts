//purity:shell
import { cropAround, inkBounds, padResize, penDown, pointIn, shrunk, strokeTo, type Pen } from "./ink.js";
import { $, $$, data, el, errorText, sendJson, toast } from "./lib.js";
import { answerOf, fillIn, howSigned, isUnsigned, scrollBehavior } from "./words.js";

const v = data<{ token: string; name: string }>("sign");

type Input = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
const inputs = () => $$<Input>("[data-field]");

const valueOf = (i: Input) => answerOf(i.type, "checked" in i && i.checked, i.value);
const values = () => Object.fromEntries(inputs().map((i) => [i.dataset.field!, valueOf(i)]));
const labelOf = (i: Input) => i.closest(".fld")?.querySelector(".fld-label, span")?.firstChild?.textContent?.trim() ?? "this field";

const missing = () => inputs().filter((i) => i.required && !valueOf(i));

document.addEventListener("input", (e) => (e.target as Element).closest(".fld")?.classList.remove("missing"));
document.addEventListener("change", (e) => (e.target as Element).closest(".fld")?.classList.remove("missing"));

const isEscape = (e: KeyboardEvent) => e.key === "Escape";
const isOn = (e: Event, node: Node) => e.target === node;

const sheet = (content: HTMLElement) => {
  const bg = el("div", { class: "sheet-bg", role: "dialog", "aria-modal": "true" }, content);
  const esc = (e: KeyboardEvent) => isEscape(e) && close();
  const close = () => (bg.remove(), removeEventListener("keydown", esc));
  bg.addEventListener("click", (e) => isOn(e, bg) && close());
  addEventListener("keydown", esc);
  document.body.append(bg);
  return close;
};

const trim = (c: HTMLCanvasElement) => {
  const { data: px, width, height } = c.getContext("2d")!.getImageData(0, 0, c.width, c.height);
  const ink = inkBounds(px, width, height);
  if (!ink) return "";
  const from = cropAround(ink);
  const out = el("canvas", { width: from.width, height: from.height });
  out.getContext("2d")!.drawImage(c, from.x, from.y, out.width, out.height, 0, 0, out.width, out.height);
  const size = shrunk(out);
  if (!size) return out.toDataURL("image/png");
  const small = el("canvas", size);
  small.getContext("2d")!.drawImage(out, 0, 0, small.width, small.height);
  return small.toDataURL("image/png");
};

const INK = "#121633";

const isDraw = (mode: "draw" | "type") => mode === "draw";
const signatureSheet = (done: (png: string, how: "drawn" | "typed") => Promise<boolean>) => {
  const canvas = el("canvas");
  const clear = el("button", { class: "btn small ghost clear", type: "button" }, "Clear");
  const pad = el("div", { class: "pad" }, canvas, el("span", { class: "baseline" }), el("span", { class: "x" }, "×"), clear);
  const ctx = () => canvas.getContext("2d")!;
  const sizeCanvas = () => {
    const size = padResize(canvas, pad.getBoundingClientRect(), devicePixelRatio);
    if (!size) return;
    canvas.setAttribute("width", String(size.width));
    canvas.setAttribute("height", String(size.height));
    canvas.toggleAttribute("data-inked", false);
    const c = ctx();
    c.setTransform(size.dpr, 0, 0, size.dpr, 0, 0);
    c.lineCap = "round";
    c.lineJoin = "round";
    c.strokeStyle = INK;
  };
  let last: Pen | null = null;
  const at = (e: PointerEvent) => pointIn(canvas.getBoundingClientRect(), e);
  canvas.addEventListener("pointerdown", (e) => {
    canvas.setPointerCapture(e.pointerId);
    const p = at(e);
    last = penDown(p);
    const c = ctx();
    c.beginPath();
    c.arc(p.x, p.y, 1.3, 0, Math.PI * 2);
    c.fillStyle = INK;
    c.fill();
    canvas.toggleAttribute("data-inked", true);
    sign.toggleAttribute("disabled", false);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!last) return;
    (e.getCoalescedEvents?.() ?? [e]).forEach((ev) => {
      const p = at(ev);
      const stroke = strokeTo(last!, p);
      const c = ctx();
      c.lineWidth = stroke.width;
      c.beginPath();
      c.moveTo(last!.x, last!.y);
      c.quadraticCurveTo(last!.x, last!.y, stroke.mid.x, stroke.mid.y);
      c.lineTo(p.x, p.y);
      c.stroke();
      last = stroke.next;
    });
  });
  ["pointerup", "pointercancel"].forEach((t) => canvas.addEventListener(t, () => (last = null)));
  clear.addEventListener("click", () => {
    ctx().clearRect(0, 0, canvas.width, canvas.height);
    canvas.toggleAttribute("data-inked", false);
    sign.toggleAttribute("disabled", true);
  });

  const typed = el("input", { type: "text", value: v.name, maxlength: 60, "aria-label": "Your name" });
  const look = el("div", { class: "typed" }, v.name);
  typed.addEventListener("input", () => {
    look.replaceChildren(typed.value);
    sign.toggleAttribute("disabled", !typed.value.trim());
  });
  const typedPng = async () => {
    await document.fonts.load('600 96px "Caveat"');
    const c = el("canvas", { width: 1400, height: 220 });
    const g = c.getContext("2d")!;
    g.font = '600 120px "Caveat", cursive';
    g.fillStyle = INK;
    g.textBaseline = "middle";
    g.fillText(typed.value.trim(), 20, 120, 1360);
    return trim(c);
  };

  const drawPanel = el("div", {}, pad);
  const typePanel = el("div", { hidden: true }, el("div", { class: "field" }, typed), look);
  const drawing = () => !drawPanel.hidden;
  const unsigned = () => isUnsigned(drawing(), canvas.hasAttribute("data-inked"), typed.value);
  const tab = (label: string, m: "draw" | "type") =>
    el(
      "button",
      {
        type: "button",
        role: "tab",
        "aria-selected": String(m === "draw"),
        onclick: (e: Event) => {
          tabs.querySelectorAll("button").forEach((b) => b.setAttribute("aria-selected", String(b === e.currentTarget)));
          drawPanel.toggleAttribute("hidden", !isDraw(m));
          typePanel.toggleAttribute("hidden", isDraw(m));
          const shown = drawing();
          if (shown) sizeCanvas();
          sign.toggleAttribute("disabled", unsigned());
        },
      },
      label,
    );
  const tabs = el("div", { class: "tabs", role: "tablist" }, tab("Draw", "draw"), tab("Type", "type"));
  const sign = el("button", { class: "btn primary big block", type: "button", disabled: true }, "Sign");
  const close = sheet(
    el("div", { class: "sheet" }, el("h2", {}, "Your signature"), tabs, drawPanel, typePanel, el("p", { class: "muted small", style: { margin: "14px 0" } }, "By tapping Sign, you agree to sign this electronically."), sign),
  );
  requestAnimationFrame(sizeCanvas);
  sign.addEventListener("click", async () => {
    const drawn = drawing();
    const png = drawn ? trim(canvas) : await typedPng();
    if (!png) return toast("Draw your signature first.");
    sign.classList.add("busy");
    sign.replaceChildren("Signing…");
    const signed = await done(png, howSigned(drawn));
    if (signed) return close();
    sign.classList.remove("busy");
    sign.replaceChildren("Sign");
  });
};

const submit = async (png: string, how: "drawn" | "typed") => {
  const res = await sendJson(`/s/${v.token}/sign`, "POST", { values: values(), signature: png, signature_kind: how }).catch(() => undefined);
  if (res?.ok) {
    location.assign((await res.json()).url);
    return true;
  }
  toast(res ? await errorText(res) : "Couldn't reach the server. Check your connection and try again.");
  return false;
};

$("#tap")!.addEventListener("click", () => {
  const left = missing();
  if (left.length) {
    left.forEach((i) => i.closest(".fld")?.classList.add("missing"));
    const first = left[0];
    first.closest(".fld")!.scrollIntoView({ behavior: scrollBehavior(matchMedia("(prefers-reduced-motion: reduce)").matches), block: "center" });
    setTimeout(() => first.focus({ preventScroll: true }), 300);
    return toast(fillIn(left.length, labelOf(first)));
  }
  signatureSheet(submit);
});

$("#decline-open")?.addEventListener("click", () => {
  const reason = el("textarea", { maxlength: 500, placeholder: "Reason (optional)", "aria-label": "Reason" });
  const button = el("button", { class: "btn big block danger", type: "button" }, "Decline");
  const close = sheet(el("div", { class: "sheet" }, el("h2", {}, "Decline to sign?"), el("div", { class: "field" }, reason), button));
  button.addEventListener("click", async () => {
    button.classList.add("busy");
    const res = await sendJson(`/s/${v.token}/decline`, "POST", { reason: reason.value }).catch(() => undefined);
    if (res?.ok) return location.assign((await res.json()).url);
    button.classList.remove("busy");
    toast(res ? await errorText(res) : "Couldn't reach the server. Try again.");
    close();
  });
});
