import { it, expect, vi } from "vitest";
import { SharedRead } from "../src/dashboard/shared-read.js";
it("coalesces concurrent reads, expires successes and keeps keys separate", async () => {
  vi.useFakeTimers();
  try {
    const cache = new SharedRead<string, number>(2000);
    const load = vi.fn(async () => 1);
    expect(await Promise.all([cache.get("a", load), cache.get("a", load)])).toEqual([1,1]);
    await cache.get("a", load); expect(load).toHaveBeenCalledTimes(1);
    await cache.get("b", load); expect(load).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(2001); await cache.get("a", load); expect(load).toHaveBeenCalledTimes(3);
  } finally { vi.useRealTimers(); }
});
it("does not retain a failed read", async () => {
  const cache = new SharedRead<string, number>(2000);
  const load = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(2);
  await expect(cache.get("a", load)).rejects.toThrow("offline");
  expect(await cache.get("a", load)).toBe(2);
  expect(load).toHaveBeenCalledTimes(2);
});
