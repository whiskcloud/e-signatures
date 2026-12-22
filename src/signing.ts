import { isSignatureImage, whoseTurn, type Contract, type LinkState, type Signer } from "./model.js";

export const sentOrLater = (c: Contract | undefined): Contract | undefined => (c?.status === "draft" ? undefined : c);

type Closed = "declined" | "youDeclined" | "withdrawn" | "expired";
type View = Readonly<{ closed: Closed; open?: undefined }> | Readonly<{ closed?: undefined; open: Exclude<LinkState, "declined" | "withdrawn" | "expired"> }>;

export const viewOf = (state: LinkState, me: Signer): View => {
  if (state === "declined") return { closed: me.status === "declined" ? "youDeclined" : "declined" };
  if (state === "expired" || state === "withdrawn") return { closed: state };
  return { open: state };
};

export const scriptsFor = (state: LinkState): readonly string[] => (state === "sign" ? ["sign"] : []);

export const waitingOnNames = (c: Contract, me: Signer, all: readonly Signer[]) =>
  whoseTurn(c.in_order, all)
    .filter((r) => r.id !== me.id)
    .map((r) => r.name)
    .join(", ");

export const signatureFrom = (v: unknown) => (isSignatureImage(v) ? v : undefined);
export const signatureKind = (v: unknown) => (v === "typed" ? "typed" : "drawn");

export const signerIn = (all: readonly Signer[], id: number) => all.find((r) => r.id === id);
