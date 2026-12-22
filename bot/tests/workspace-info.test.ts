import path from "node:path";
import { describe, expect, it } from "vitest";
import { PROJECT_ROOT, workspaceInfoTool } from "../src/llm/tools/workspace-info.js";

describe("Actual workspace identity", () => {
  it("verifies the project repository without scanning the machine", async () => {
    const result = JSON.parse(await workspaceInfoTool.execute({}, { channelId: "c", userId: "u", userName: "User", mode: "text" }));
    expect(path.resolve(result.projectRoot)).toBe(path.resolve(PROJECT_ROOT));
    expect(path.resolve(result.repositoryRoot)).toBe(path.resolve(PROJECT_ROOT));
    expect(result.projectName).toBe(path.basename(path.resolve(PROJECT_ROOT)));
    expect(result.scannedWholeMachine).toBe(false);
  });
});
