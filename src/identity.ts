export type Identity = Readonly<{
  audience: "anonymous" | "team" | "customer" | "service";
  userId?: string;
  email?: string;
  name?: string;
  groups: readonly string[];
  roles: readonly string[];
  requestId: string;
}>;

const list = (v: string | undefined) => (v ?? "").split(",").filter(Boolean);

export const identity = (h: (name: string) => string | undefined): Identity => ({
  audience: (h("x-whisk-audience") as Identity["audience"]) ?? "anonymous",
  userId: h("x-whisk-user-id"),
  email: h("x-whisk-email"),
  name: h("x-whisk-name"),
  groups: list(h("x-whisk-groups")),
  roles: list(h("x-whisk-roles")),
  requestId: h("x-whisk-request-id") ?? "",
});

export const hasRole = (id: Identity, ...roles: string[]) => roles.some((r) => id.roles.includes(r));

export const isStaff = (id: Identity) => id.audience === "team" && !!id.userId;
export const isAdmin = (id: Identity) => isStaff(id) && hasRole(id, "owner", "admin");
export const canChange = (id: Identity, ownerId: string) => isStaff(id) && (ownerId === id.userId || isAdmin(id));

const GUEST: Identity = { audience: "team", userId: "demo-guest", email: "guest@example.com", name: "Guest", roles: ["admin"], groups: [], requestId: "" };

const hasGuestCookie = (cookie: string | undefined) => /(?:^|;\s*)guest=1(?:;|$)/.test(cookie ?? "");

export const demoIdentity = (demo: boolean, id: Identity, cookie: string | undefined): Identity =>
  !demo || id.audience === "team" || !hasGuestCookie(cookie) ? id : { ...GUEST, requestId: id.requestId };
