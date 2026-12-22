import { afterEach, describe, expect, it, vi } from "vitest";
import { lookup } from "node:dns/promises";
import https from "node:https";
import { EventEmitter } from "node:events";
import { isPublicAddress, readPublicWebpage, validateWebUrl } from "../src/llm/tools/public-web.js";

vi.mock("node:dns/promises", () => ({ lookup: vi.fn() }));

afterEach(() => vi.restoreAllMocks());

describe("Public webpage boundary", () => {
  it.each(["127.0.0.1", "10.0.0.1", "169.254.169.254", "192.168.1.1", "100.64.0.1", "::1", "fe80::1", "fc00::1", "::ffff:127.0.0.1", "2002:7f00:1::", "2001:db8::1"])("blocks reserved address %s", (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });

  it.each(["8.8.8.8", "93.184.216.34", "2606:4700:4700::1111"])("allows public address %s", (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });

  it.each(["file:///etc/passwd", "ftp://example.com/file", "https://user:pass@example.com", "https://example.com:8765"])("rejects unsupported URL %s", (url) => {
    expect(() => validateWebUrl(url)).toThrow();
  });

  it.each(["http://2130706433", "http://0x7f000001", "http://0177.0.0.1", "http://[::ffff:127.0.0.1]"])("blocks alternate loopback URL %s", async (url) => {
    await expect(readPublicWebpage(url)).rejects.toThrow("blocked");
  });

  it("rejects DNS names with any private address", async () => {
    vi.mocked(lookup).mockResolvedValue([{ address: "8.8.8.8", family: 4 }, { address: "127.0.0.1", family: 4 }] as any);
    const get = vi.spyOn(https, "get");
    await expect(readPublicWebpage("https://example.com")).rejects.toThrow("blocked");
    expect(get).not.toHaveBeenCalled();
  });

  it("pins DNS to the validated address and rechecks redirect destinations", async () => {
    vi.mocked(lookup).mockResolvedValue([{ address: "93.184.216.34", family: 4 }] as any);
    const get = vi.spyOn(https, "get").mockImplementation(((url: URL, options: any, callback: any) => {
      options.lookup(url.hostname, { all: true }, (error: unknown, addresses: any[]) => {
        expect(error).toBeNull();
        expect(addresses).toEqual([{ address: "93.184.216.34", family: 4 }]);
      });
      const response = Object.assign(new EventEmitter(), {
        statusCode: 302, headers: { location: "http://127.0.0.1:80/private" }, destroy: vi.fn(),
      });
      queueMicrotask(() => callback(response));
      return new EventEmitter();
    }) as any);
    await expect(readPublicWebpage("https://example.com")).rejects.toThrow("blocked");
    expect(get).toHaveBeenCalledTimes(1);
  });

  it("limits response size before converting it to text", async () => {
    vi.mocked(lookup).mockResolvedValue([{ address: "93.184.216.34", family: 4 }] as any);
    vi.spyOn(https, "get").mockImplementation(((_url: URL, _options: any, callback: any) => {
      const response = Object.assign(new EventEmitter(), {
        statusCode: 200, headers: { "content-type": "text/html" }, destroy: vi.fn(),
      });
      queueMicrotask(() => {
        callback(response);
        response.emit("data", Buffer.alloc(1024 * 1024 + 1));
      });
      return new EventEmitter();
    }) as any);
    await expect(readPublicWebpage("https://example.com")).rejects.toThrow("1 MiB");
  });
});
