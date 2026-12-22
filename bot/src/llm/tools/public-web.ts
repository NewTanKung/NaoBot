import { lookup } from "node:dns/promises";
import type { LookupAddress } from "node:dns";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP } from "node:net";

const blocked = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10],
  ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16],
  ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
  ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blocked.addSubnet(address, prefix, "ipv4");
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");
blocked.addSubnet("2001::", 23, "ipv6");
blocked.addSubnet("2001:db8::", 32, "ipv6");
blocked.addSubnet("2002::", 16, "ipv6");
blocked.addSubnet("3fff::", 20, "ipv6");

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !blocked.check(address, "ipv4");
  return family === 6 && globalV6.check(address, "ipv6") && !blocked.check(address, "ipv6");
}

export function validateWebUrl(value: string): URL {
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new Error("Only public HTTP(S) URLs without credentials are supported");
  }
  if (url.port && url.port !== "80" && url.port !== "443") {
    throw new Error("Only standard web ports are supported");
  }
  return url;
}

// Resolve once and pin the checked address to the socket, including each redirect.
export async function readPublicWebpage(value: string, parentSignal?: AbortSignal): Promise<string> {
  const timeout = AbortSignal.timeout(6000);
  const signal = parentSignal ? AbortSignal.any([parentSignal, timeout]) : timeout;
  let url = validateWebUrl(value);
  for (let redirects = 0; redirects <= 3; redirects++) {
    signal.throwIfAborted();
    const hostname = url.hostname.replace(/^\[|\]$/g, "");
    const addresses = isIP(hostname)
      ? [{ address: hostname, family: isIP(hostname) }]
      : await new Promise<LookupAddress[]>((resolve, reject) => {
          const onAbort = () => reject(signal.reason);
          signal.addEventListener("abort", onAbort, { once: true });
          lookup(hostname, { all: true }).then(resolve, reject).finally(() => {
            signal.removeEventListener("abort", onAbort);
          });
        });
    signal.throwIfAborted();
    if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
      throw new Error("Access to private or reserved network addresses is blocked");
    }
    const pinned = addresses[0];
    const result = await new Promise<{ text?: string; location?: string }>((resolve, reject) => {
      const request = (url.protocol === "https:" ? https : http).get(url, {
        signal,
        agent: false,
        // Node may request either a single address or all addresses.
        lookup: ((_host: string, options: any, callback: any) => {
          if (options.all) callback(null, [pinned]);
          else callback(null, pinned.address, pinned.family);
        }) as any,
        headers: { "User-Agent": "NaoBot/1.0", "Accept": "text/html,text/plain", "Accept-Encoding": "identity" },
      }, (response) => {
        response.on("error", reject);
        const status = response.statusCode ?? 0;
        if ([301, 302, 303, 307, 308].includes(status) && response.headers.location) {
          resolve({ location: response.headers.location });
          response.destroy();
          return;
        }
        if (status < 200 || status >= 300) {
          reject(new Error(`HTTP ${status}`));
          response.destroy();
          return;
        }
        if (!/^(text\/(html|plain)|application\/xhtml\+xml)\b/i.test(response.headers["content-type"] ?? "")) {
          reject(new Error("Unsupported webpage content type"));
          response.destroy();
          return;
        }
        const chunks: Buffer[] = [];
        let bytes = 0;
        response.on("data", (chunk: Buffer) => {
          bytes += chunk.length;
          if (bytes > 1024 * 1024) {
            reject(new Error("Webpage exceeds the 1 MiB limit"));
            response.destroy();
          } else chunks.push(chunk);
        });
        response.on("end", () => resolve({ text: Buffer.concat(chunks).toString("utf8") }));
      });
      request.on("error", reject);
    });
    if (result.location) url = validateWebUrl(new URL(result.location, url).href);
    else return result.text ?? "";
  }
  throw new Error("Too many webpage redirects");
}
