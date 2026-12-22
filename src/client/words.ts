export type Challenge = { algorithm: string; challenge: string; maxnumber?: number; salt: string; signature: string };

export type Refusal = Readonly<{ error?: { code?: string; details?: { challenge?: Challenge } } }>;

export const challengeIn = (body: Refusal | null) => (body?.error?.code === "CHALLENGE_REQUIRED" ? body.error.details?.challenge : undefined);

export const hex = (buf: ArrayBuffer) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");

export const solution = (c: Challenge, number: number) => JSON.stringify({ algorithm: c.algorithm, challenge: c.challenge, number, salt: c.salt, signature: c.signature });

export const matches = (digest: ArrayBuffer, challenge: string) => hex(digest) === challenge;

export const propKind = (key: string, value: unknown) => (key === "style" && typeof value === "object" ? "style" : key.startsWith("on") && typeof value === "function" ? "listener" : "attribute");

export const attributeValue = (value: unknown) => (value === true ? "" : String(value));

export const kindIconName = <N extends string>(kind: string, known: Readonly<Record<N, string>>) => (kind === "signature" ? "sign" : kind in known ? kind : "text") as N;

export const answerOf = (type: string, checked: boolean, value: string) => (type === "checkbox" ? (checked ? "yes" : "") : value.trim());

export const isUnsigned = (drawing: boolean, inked: boolean, typed: string) => (drawing ? !inked : !typed.trim());

export const howSigned = (drawn: boolean) => (drawn ? "drawn" : "typed");

export const fillIn = (count: number, first: string) => (count === 1 ? `Fill in ${first}` : `Fill in ${count} fields`);

export const scrollBehavior = (reducedMotion: boolean): ScrollBehavior => (reducedMotion ? "auto" : "smooth");

export const completedLine = (completed: string | null) => `Signed by everyone${completed ? ` and completed ${completed}` : ""}. It hasn't changed since.`;

export const signerLine = (s: Readonly<{ name: string; signed: string | null }>) => `${s.name}${s.signed ? `, signed ${s.signed}` : ""}`;

export const verdictLook = (good: boolean) => (good ? { box: "verdict", mark: "check" as const } : { box: "verdict no", mark: "x" as const });

export const isAbsent = (v: unknown): v is null | undefined | false => v === undefined || v === null || v === false;

export const SIGNER_COLORS = ["#e85d2a", "#2f6fdf", "#1f9d6b", "#9b4fd8", "#d4a017", "#d6407a", "#14919b", "#6b7280"] as const;
export const colorOf = (position: number) => SIGNER_COLORS[(Math.max(1, position) - 1) % SIGNER_COLORS.length];

export const rowLook = (index: number) => ({ color: SIGNER_COLORS[index % SIGNER_COLORS.length], number: String(index + 1) });

export const isRefusal = (ok: boolean, contentType: string | null) => !ok && !!contentType?.includes("json");

export const candidates = (c: Challenge) => Array((c.maxnumber ?? 1_000_000) + 1).keys();

export const salted = (c: Challenge, number: number) => c.salt + number;
