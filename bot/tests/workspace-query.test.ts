import { beforeEach, describe, expect, it, vi } from "vitest";
import { getWorkspaceIntent, runWorkspaceQuery } from "../src/llm/workspace-query.js";
import type { ToolContext } from "../src/llm/tools/types.js";

const mocks = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock("../src/llm/tools/registry.js", () => ({ globalToolRegistry: { call: mocks.call } }));
const ctx: ToolContext = { channelId: "c", userId: "u", userName: "User", mode: "text" };
const info = {
  projectName: "NaoBot", projectRoot: "D:/KMITL_Project/NaoBot", repositoryRoot: "D:/KMITL_Project/NaoBot",
  scannedWholeMachine: false, mcpServers: [{ name: "filesystem", status: "connected" }],
};
beforeEach(() => { mocks.call.mockReset().mockResolvedValue(JSON.stringify(info)); });

describe("Workspace inspection intent", () => {
  it.each([
    ["Repo ที่เข้าถึงได้ตอนนี้มีอะไรบ้าง", "workspace"],
    ["เช็ค git ทั้งหมดบนเครื่อง", "workspace"],
    ["เข้าGithubไดมั้ย", "github_connection"],
    ["ตอนนี้เชื่อม github ผ่านอะไร", "github_connection"],
    ["เช็ค git status", "git_status"],
    ["ดูประวัติ commit ล่าสุด", "git_log"],
  ])("routes %s to a real read-only tool", (text, intent) => {
    expect(getWorkspaceIntent(text)).toBe(intent);
  });
  it.each(["web-shop คืออะไร", "อธิบายว่า Git คืออะไร", "ดู git status แล้ว push", "ช่วย clone repo นี้", "สร้าง repo ใหม่"])("does not misroute %s", (text) => {
    expect(getWorkspaceIntent(text)).toBeUndefined();
  });
});

describe("Grounded workspace responses", () => {
  it("runs an actual workspace tool and reports only its result and scope", async () => {
    const start = vi.fn();
    const finish = vi.fn();
    const reply = await runWorkspaceQuery("workspace", ctx, { onToolStart: start, onToolFinish: finish });
    expect(mocks.call).toHaveBeenCalledWith("workspace_info", {}, ctx);
    expect(reply).toContain(info.repositoryRoot);
    expect(reply).toContain("ยังไม่ได้สแกน");
    expect(reply).not.toContain("web-shop");
    expect(start).toHaveBeenCalledWith("workspace_info", {});
    expect(finish).toHaveBeenCalledWith("workspace_info", {}, JSON.stringify(info), false);
  });
  it("does not invent a repo when the Git check cannot confirm one", async () => {
    mocks.call.mockResolvedValue(JSON.stringify({ ...info, repositoryRoot: null }));
    await expect(runWorkspaceQuery("workspace", ctx, {})).resolves.toContain("ยังตรวจยืนยันว่าเป็น Git repo ไม่ได้");
  });
  it("does not imply that local Git confirms GitHub access", async () => {
    const reply = await runWorkspaceQuery("github_connection", ctx, {});
    expect(reply).toContain("filesystem");
    expect(reply).toContain("ยังไม่ยืนยัน");
  });
  it("reports failures without fabricating inspection results", async () => {
    mocks.call.mockRejectedValue(new Error("permission denied"));
    const finish = vi.fn();
    const reply = await runWorkspaceQuery("workspace", ctx, { onToolFinish: finish });
    expect(reply).toContain("ตรวจครั้งนี้ไม่สำเร็จ");
    expect(reply).not.toContain("NaoBot");
    expect(finish).toHaveBeenCalledWith("workspace_info", {}, "permission denied", true);
  });
  it("preserves cancellation instead of claiming inspection completed", async () => {
    const controller = new AbortController();
    mocks.call.mockImplementation(async () => { controller.abort(); return JSON.stringify(info); });
    await expect(runWorkspaceQuery("workspace", { ...ctx, signal: controller.signal }, {})).rejects.toMatchObject({ name: "AbortError" });
  });
});
