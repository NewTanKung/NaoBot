import { afterEach, describe, expect, it } from "vitest";
import { isAdmin } from "../src/discord/guards.js";
import { config } from "../src/config.js";

const originalRole = config.ADMIN_ROLE_ID;
afterEach(() => { config.ADMIN_ROLE_ID = originalRole; });
describe("Discord admin permission shapes", () => {
  it("accepts administrator permissions in an uncached interaction payload", () => {
    expect(isAdmin({ permissions: "8", roles: [] })).toBe(true);
  });
  it("recognizes the configured role in an uncached interaction payload", () => {
    config.ADMIN_ROLE_ID = "admin-role";
    expect(isAdmin({ permissions: "0", roles: ["admin-role"] })).toBe(true);
    expect(isAdmin({ permissions: "0", roles: [] })).toBe(false);
  });
  it("keeps cached guild-member permission support", () => {
    expect(isAdmin({ permissions: { has: () => true }, roles: { cache: new Map() } } as any)).toBe(true);
    expect(isAdmin(null)).toBe(false);
  });
});
