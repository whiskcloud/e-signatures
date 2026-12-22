export const familyName = (version: number) => (version === 6 ? "ipv6" : "ipv4");
export const isLocalHttp = (url: URL) => url.protocol === "http:" && url.hostname === "localhost";
export const isHttps = (url: URL) => url.protocol === "https:";
export const bareHost = (host: string) => host.replace(/^\[|\]$/g, "");
export const answeredWith = (status: number) => ({ status, ok: status >= 200 && status < 300 });
