export const familyName = (version: number) => (version === 6 ? "ipv6" : "ipv4");
export const isLocalHttp = (url: URL) => url.protocol === "http:" && url.hostname === "localhost";
export const isHttps = (url: URL) => url.protocol === "https:";
export const bareHost = (host: string) => host.replace(/^\[|\]$/g, "");
export const answeredWith = (status: number) => ({ status, ok: status >= 200 && status < 300 });

export const noneSafe = (list: readonly { address: string }[], isPrivate: (ip: string) => boolean) => !list.length || list.some((a) => isPrivate(a.address));

export const postPlan = (raw: string, allowLocal: boolean, isPrivateLiteral: (host: string) => boolean) => {
  const url = new URL(raw);
  const local = allowLocal && isLocalHttp(url);
  const host = bareHost(url.hostname);
  const refusal = !isHttps(url) && !local ? ("scheme" as const) : !local && isPrivateLiteral(host) ? ("address" as const) : undefined;
  return { url, local, host, refusal };
};
