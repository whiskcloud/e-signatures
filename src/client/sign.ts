// The signing page: the agreement with the signer's fields in place, and one button at the
// bottom. Tap to sign checks the fields, then asks for a drawn or typed signature; tapping Sign
// signs.
import { $, $$, data, el, errorText, sendJson, toast } from "./lib.js";

const v = data<{ token: string; name: string }>("sign");

type Input = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
const inputs = () => $$<Input>("[data-field]");

const valueOf = (i: Input) => (i instanceof HTMLInputElement && i.type === "checkbox" ? (i.checked ? "yes" : "") : i.value.trim());
const values = () => Object.fromEntries(inputs().map((i) => [i.dataset.field!, valueOf(i)]));
const labelOf = (i: Input) => i.closest(".fld")?.querySelector(".fld-label, span")?.firstChild?.textContent?.trim() ?? "this field";

const missing = () => inputs().filter((i) => i.required && !valueOf(i));

document.addEventListener("input", (e) => (e.target as Element).closest(".fld")?.classList.remove("missing"));
document.addEventListener("change", (e) => (e.target as Element).closest(".fld")?.classList.remove("missing"));

// ----- Sheets -----

const sheet = (content: HTMLElement) => {
  const bg = el("div", { class: "sheet-bg", role: "dialog", "aria-modal": "true" }, content);
  const esc = (e: KeyboardEvent) => e.key === "Escape" && close();
  const close = () => (bg.remove(), removeEventListener("keydown", esc));
  bg.addEventListener("click", (e) => e.target === bg && close());
  addEventListener("keydown", esc);
  document.body.append(bg);
  return close;
};

// trim crops a canvas to its ink, with a little margin, and answers a PNG data URL at most 600
// pixels wide.
const trim = (c: HTMLCanvasElement) => {
  const { data: px, width, height } = c.getContext("2d")!.getImageData(0, 0, c.width, c.height);
  let [x0, y0, x1, y1] = [width, height, -1, -1];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if (px[(y * width + x) * 4 + 3] > 8) {
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
  if (x1 < 0) return "";
  const m = 6;
  const out = el("canvas", { width: x1 - x0 + 2 * m, height: y1 - y0 + 2 * m });
  out.getContext("2d")!.drawImage(c, x0 - m, y0 - m, out.width, out.height, 0, 0, out.width, out.height);
  if (out.width <= 600) return out.toDataURL("image/png");
  const small = el("canvas", { width: 600, height: Math.round((out.height * 600) / out.width) });
  small.getContext("2d")!.drawImage(out, 0, 0, small.width, small.height);
  return small.toDataURL("image/png");
};

const INK = "#121633";

// signatureSheet asks for a signature, drawn with a finger or mouse, or typed in a handwriting
// font, and answers it as a PNG.
const signatureSheet = (done: (png: string, how: "drawn" | "typed") => Promise<boolean>) => {
  let mode: "draw" | "type" = "draw";
  let strokes = 0;

  const canvas = el("canvas");
  const clear = el("button", { class: "btn small ghost clear", type: "button" }, "Clear");
  const pad = el("div", { class: "pad" }, canvas, el("span", { class: "baseline" }), el("span", { class: "x" }, "×"), clear);
  const ctx = () => canvas.getContext("2d")!;
  const sizeCanvas = () => {
    const r = pad.getBoundingClientRect();
    const dpr = Math.min(devicePixelRatio || 1, 3);
    canvas.width = Math.round(r.width * dpr);
    canvas.height = Math.round(r.height * dpr);
    const c = ctx();
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.lineCap = "round";
    c.lineJoin = "round";
    c.strokeStyle = INK;
  };
  let last: { x: number; y: number; t: number; w: number } | null = null;
  const at = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top, t: e.timeStamp };
  };
  canvas.addEventListener("pointerdown", (e) => {
    canvas.setPointerCapture(e.pointerId);
    const p = at(e);
    last = { ...p, w: 2.6 };
    const c = ctx();
    c.beginPath();
    c.arc(p.x, p.y, 1.3, 0, Math.PI * 2);
    c.fillStyle = INK;
    c.fill();
    strokes++;
    sign.disabled = false;
  });
  // Smooth strokes, a little thinner when the pen moves fast.
  canvas.addEventListener("pointermove", (e) => {
    if (!last) return;
    (e.getCoalescedEvents?.() ?? [e]).forEach((ev) => {
      const p = at(ev);
      const speed = Math.hypot(p.x - last!.x, p.y - last!.y) / Math.max(1, p.t - last!.t);
      const w = Math.max(1.4, Math.min(3.2, last!.w * 0.7 + (3.4 - speed * 1.4) * 0.3));
      const c = ctx();
      c.lineWidth = w;
      c.beginPath();
      c.moveTo(last!.x, last!.y);
      c.quadraticCurveTo(last!.x, last!.y, (last!.x + p.x) / 2, (last!.y + p.y) / 2);
      c.lineTo(p.x, p.y);
      c.stroke();
      last = { ...p, w };
    });
  });
  ["pointerup", "pointercancel"].forEach((t) => canvas.addEventListener(t, () => (last = null)));
  clear.addEventListener("click", () => {
    ctx().clearRect(0, 0, canvas.width, canvas.height);
    strokes = 0;
    sign.disabled = true;
  });

  const typed = el("input", { type: "text", value: v.name, maxlength: 60, "aria-label": "Your name" });
  const look = el("div", { class: "typed" }, v.name);
  typed.addEventListener("input", () => {
    look.textContent = typed.value;
    sign.disabled = !typed.value.trim();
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
  const tab = (label: string, m: "draw" | "type") =>
    el(
      "button",
      {
        type: "button",
        role: "tab",
        "aria-selected": String(mode === m),
        onclick: (e: Event) => {
          mode = m;
          tabs.querySelectorAll("button").forEach((b) => b.setAttribute("aria-selected", String(b === e.currentTarget)));
          drawPanel.hidden = m !== "draw";
          typePanel.hidden = m !== "type";
          sign.disabled = m === "draw" ? strokes === 0 : !typed.value.trim();
          if (m === "draw") sizeCanvas();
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
    const png = mode === "draw" ? trim(canvas) : await typedPng();
    if (!png) return toast("Draw your signature first.");
    sign.classList.add("busy");
    sign.textContent = "Signing…";
    if (await done(png, mode === "draw" ? "drawn" : "typed")) return close();
    sign.classList.remove("busy");
    sign.textContent = "Sign";
  });
};

// ----- Tap to sign -----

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
    first.closest(".fld")!.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "center" });
    setTimeout(() => first.focus({ preventScroll: true }), 300);
    return toast(left.length === 1 ? `Fill in ${labelOf(first)}` : `Fill in ${left.length} fields`);
  }
  signatureSheet(submit);
});

// ----- Declining -----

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
