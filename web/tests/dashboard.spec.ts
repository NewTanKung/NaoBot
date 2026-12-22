import { test, expect, type Page } from "@playwright/test";
const guildId = "333333333333333333";
test("guild picker and footer work with keyboard", async ({ page }) => {
  await mockApp(page);
  const picker = page.getByRole("button", { name: "เลือกเซิร์ฟเวอร์", exact: true });
  await picker.click();
  await expect(page.getByRole("menuitemradio")).toBeFocused();
  await expect(page.getByRole("link", { name: "เพิ่มบอทเข้าเซิร์ฟเวอร์" })).toHaveAttribute(
    "href",
    "https://discord.com/oauth2/authorize?client_id=123456789012345678&permissions=274881367104&scope=bot+applications.commands",
  );
  await page.waitForTimeout(300);
  await page.screenshot({ path: "test-results/guild-picker-dropdown.png" });
  await page.getByRole("menuitemradio").press("Enter");
  await expect(picker).toHaveAttribute("aria-expanded", "false");
  await expect(picker).toBeFocused();
  await page.getByRole("button", { name: "Privacy Policy", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Privacy Policy" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Privacy Policy" })).not.toBeVisible();
  await expect(page.getByRole("link", { name: "Report Issue" })).toHaveAttribute("href", "https://discord.com/users/675493044279312384");
});
const snapshot = {
  at: 1793966400000,
  discord: true,
  ollama: true,
  voice: true,
  mcp: [],
  guilds: [{ id: guildId, name: "Nao's little corner" }],
  activity: [],
  audit: [],
};
async function mockApp(page: Page, owner = true) {
  await page.addInitScript((data) => {
    (window as any).EventSource = class extends EventTarget {
      onerror: unknown;
      timer: number;
      constructor() {
        super();
        this.timer = window.setInterval(
          () =>
            this.dispatchEvent(
              new MessageEvent("status", { data: JSON.stringify(data) }),
            ),
          300,
        );
        (window as any).disconnectNaoStream = () => {
          clearInterval(this.timer);
          (this.onerror as () => void)?.();
        };
      }
      close() {
        clearInterval(this.timer);
      }
    };
  }, snapshot);
  const writes: Array<{ path: string; body: any }> = [];
  let entries: any[] = [],
    think = false,
    auto = true;
  await page.route("**/api/**", async (route) => {
    const request = route.request(),
      url = new URL(request.url()),
      body = request.postDataJSON();
    if (request.method() !== "GET") writes.push({ path: url.pathname, body });
    let data: any = {};
    if (url.pathname === "/api/public")
      data = {
        loginReady: true,
        name: "นาโอะ",
        inviteUrl:
          "https://discord.com/oauth2/authorize?client_id=123456789012345678&permissions=274881367104&scope=bot+applications.commands",
      };
    else if (url.pathname === "/api/me")
      data = {
        user: { id: "675493044279312384", name: "NewTan", avatar: null },
        owner,
        csrf: "test-csrf",
      };
    else if (url.pathname === "/api/guilds") data = snapshot.guilds;
    else if (url.pathname === `/api/guilds/${guildId}`)
      data = {
        settings: {
          model: "qwen3.5:9b",
          ttsEngine: "piper",
          ttsVoice: "thai-female",
          chatChannelId: "555555555555555555",
        },
        voice: null,
        channels: [{ id: "555555555555555555", name: "คุยกับนาโอะ" }],
      };
    else if (url.pathname === "/api/models")
      data = { models: ["qwen3.5:9b", "example:latest"] };
    else if (url.pathname === "/api/models/capabilities")
      data = { capabilities: ["completion", "tools", "thinking"] };
    else if (url.pathname === "/api/voices")
      data = { voxcpm2: ["nao-cheerful"], piper: ["thai-female"] };
    else if (url.pathname === "/api/me/preferences") {
      if (body.think !== undefined) think = body.think;
      if (body.auto !== undefined) auto = body.auto;
      data = { ok: true };
    } else if (
      url.pathname === "/api/me/memory" &&
      request.method() === "POST"
    ) {
      entries = [
        {
          id: 1,
          value: body.text,
          category: "preference",
          sourceId: "dashboard:test",
          sourceText: body.text,
          updatedAt: Date.now(),
        },
      ];
      data = { ok: true };
    } else if (url.pathname === "/api/me/memory")
      data = { entries, total: entries.length, page: 1, think, auto };
    else if (url.pathname.startsWith("/api/owner/prompts"))
      data = {
        content: body?.content ?? "บุคลิกเดิม",
        revision: "a".repeat(64),
      };
    else if (url.pathname === "/api/owner/mcp")
      data = {
        localTools: [{ name: "web_search" }],
        servers: [
          {
            name: "filesystem",
            status: "connected",
            tools: [{ name: "read_file" }],
          },
        ],
      };
    else if (url.pathname === "/api/owner/system/bot")
      data = { ok: true, system: { bot: body?.action === "stop" ? "offline" : "online", voice: "online", voiceManaged: true } };
    else if (url.pathname === "/api/owner/system/voice")
      data = { ok: true, system: { bot: "online", voice: body?.action === "stop" ? "offline" : "online", voiceManaged: body?.action !== "stop" } };
    else data = { ok: true };
    await route.fulfill({ json: data });
  });
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "ภาพรวมของนาโอะ" }),
  ).toBeVisible();
  await expect(page.getByText("นาโอะพร้อมใช้งาน")).toBeVisible();
  return writes;
}

test("public login is usable and links to server-side OAuth", async ({
  page,
}) => {
  await page.route("**/api/public", (route) =>
    route.fulfill({ json: { loginReady: true } }),
  );
  await page.route("**/api/me", (route) =>
    route.fulfill({ status: 401, json: { error: "เข้าสู่ระบบ" } }),
  );
  await page.goto("/");
  await expect(
    page.getByRole("link", { name: "เข้าสู่ระบบด้วย Discord" }),
  ).toHaveAttribute("href", "/auth/discord");
  await page.screenshot({
    path: "test-results/login-desktop.png",
    fullPage: true,
  });
});
test("desktop overview and settings use real mutation feedback", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const writes = await mockApp(page);
  await page.screenshot({
    path: "test-results/overview-desktop.png",
    fullPage: true,
  });
  await page
    .getByRole("button", { name: "ตั้งค่าเซิร์ฟเวอร์", exact: true })
    .click();
  await page.getByLabel("โมเดล Ollama").selectOption("example:latest");
  await page.getByRole("button", { name: "บันทึกการตั้งค่า" }).click();
  await expect(page.getByRole("status")).toContainText("บันทึกเรียบร้อยแล้ว");
  expect(
    writes.find((write) => write.path.endsWith("/settings"))?.body.model,
  ).toBe("example:latest");
  expect(errors).toEqual([]);
});
test("private memory and preferences stay in the selected area", async ({
  page,
}) => {
  const writes = await mockApp(page);
  await page
    .getByRole("navigation", { name: "เมนูหลัก" })
    .getByRole("button", { name: "ความจำของฉัน", exact: true })
    .click();
  await page.getByLabel("แยกความจำตามพื้นที่").selectOption(`guild:${guildId}`);
  await expect(
    page.getByRole("switch", { name: "Think Mode", exact: true }),
  ).toBeEnabled();
  await page.getByRole("switch", { name: "Think Mode", exact: true }).click();
  await expect(
    page.getByRole("switch", { name: "Think Mode", exact: true }),
  ).toHaveAttribute("aria-checked", "true");
  await page.getByLabel("เพิ่มเรื่องที่อยากจำ").fill("ผมชอบดื่มมัทฉะ");
  await page.getByRole("button", { name: "บันทึกความจำ", exact: true }).click();
  await expect(
    page.locator("article p").filter({ hasText: "ผมชอบดื่มมัทฉะ" }),
  ).toBeVisible();
  expect(writes.every((write) => write.body.scope === `guild:${guildId}`)).toBe(
    true,
  );
});
test("prompt changes require a preview and confirmation", async ({ page }) => {
  const writes = await mockApp(page);
  await page
    .getByRole("button", { name: "บุคลิกและกฎเสียง", exact: true })
    .click();
  await page.getByLabel("เนื้อหากฎ").fill("บุคลิกใหม่");
  await page.getByRole("button", { name: "ตรวจและบันทึก" }).click();
  await expect(page.getByRole("dialog")).toContainText("ก่อนแก้");
  expect(writes).toHaveLength(0);
  await page.getByRole("button", { name: "ยืนยัน", exact: true }).click();
  await expect(page.getByRole("status")).toContainText(
    "ดำเนินการเรียบร้อยแล้ว",
  );
  expect(writes[0].body).toEqual({
    content: "บุคลิกใหม่",
    revision: "a".repeat(64),
  });
});
test("mobile dark mode, reduced motion, and keyboard dialog remain accessible", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await mockApp(page, false);
  await page.screenshot({
    path: "test-results/overview-mobile-dark.png",
    fullPage: true,
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.getByRole("button", { name: "เปิดเมนู", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "บุคลิกและกฎเสียง", exact: true }),
  ).toHaveCount(0);
  await page
    .getByRole("button", { name: "ตั้งค่าเซิร์ฟเวอร์", exact: true })
    .click();
  await page.getByRole("button", { name: "ล้างบริบทห้องที่เลือก" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  expect(
    await page
      .getByRole("dialog")
      .evaluate((element) => getComputedStyle(element).transform),
  ).toBe("none");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).not.toBeVisible();
});

test("redesign keeps every management page readable with long data and larger text", async ({
  page,
}) => {
  await mockApp(page);
  const longModel = "hf.co/lucifer053/gemma-4-12b-it-uncensored-th-gguf:Q4_K_M";
  await page.route(`**/api/guilds/${guildId}`, (route) =>
    route.fulfill({
      json: {
        settings: {
          model: longModel,
          ttsEngine: "piper",
          ttsVoice: "thai-female",
          chatChannelId: null,
        },
        voice: null,
        channels: [],
      },
    }),
  );
  await page.reload();
  await expect(page.getByText(longModel, { exact: true })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  expect(
    await page.evaluate(
      () =>
        document.fonts.check('500 16px "Inter Variable"') &&
        document.fonts.check('500 16px "Noto Sans Thai Variable"', "ภาษาไทย"),
    ),
  ).toBe(true);
  await expect(
    page.getByRole("button", { name: "ออกจากระบบ", exact: true }),
  ).toBeInViewport();
  for (const size of [
    { width: 1440, height: 900 },
    { width: 360, height: 800 },
  ]) {
    await page.setViewportSize(size);
    await page.evaluate(
      (size) => (document.documentElement.style.fontSize = size),
      size.width < 800 ? "32px" : "20px",
    );
    for (const section of [
      "ตั้งค่าเซิร์ฟเวอร์",
      "ห้องเสียง",
      "ความจำของฉัน",
      "บุคลิกและกฎเสียง",
      "เครื่องมือและ MCP",
      "กิจกรรม",
    ]) {
      if (size.width < 800)
        await page
          .getByRole("button", { name: "เปิดเมนู", exact: true })
          .click();
      await page
        .getByRole("navigation")
        .getByRole("button", { name: section, exact: true })
        .click();
      await expect(
        page.getByRole("heading", { level: 1, name: section, exact: true }),
      ).toBeVisible();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
    }
    if (size.width === 1440) {
      await page
        .getByRole("button", { name: "ห้องเสียง", exact: true })
        .click();
      await page.screenshot({
        path: "test-results/voice-desktop-large-text.png",
        fullPage: true,
      });
      await page
        .getByRole("button", { name: "เครื่องมือและ MCP", exact: true })
        .click();
      await expect(page.getByText("web_search", { exact: true })).toBeVisible();
      await page.screenshot({
        path: "test-results/tools-desktop-large-text.png",
        fullPage: true,
      });
    }
  }
});

test("disconnected live data and failed saves stay visible without a false success", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await mockApp(page);
  await page.evaluate(() => (window as any).disconnectNaoStream());
  await expect(
    page.getByText("การเชื่อมต่อสดขาดหาย", { exact: false }),
  ).toBeVisible();
  await expect(page.locator(".live-label")).toHaveText("ข้อมูลเก่า");
  await expect(
    page.getByRole("heading", { name: "นาโอะพร้อมใช้งาน", exact: true }),
  ).toHaveCount(0);
  await page.screenshot({
    path: "test-results/overview-stale-dark.png",
    fullPage: true,
  });
  await page.route(`**/api/guilds/${guildId}/settings`, (route) =>
    route.fulfill({
      status: 503,
      json: { error: "ยังเชื่อมต่อโมเดลไม่ได้ กรุณาลองใหม่" },
    }),
  );
  await page
    .getByRole("button", { name: "ตั้งค่าเซิร์ฟเวอร์", exact: true })
    .click();
  await page
    .getByRole("button", { name: "บันทึกการตั้งค่า", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText("กรุณาลองใหม่");
  await expect(page.getByRole("status")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "บันทึกการตั้งค่า", exact: true }),
  ).toBeEnabled();
  await page.screenshot({
    path: "test-results/settings-error-dark.png",
    fullPage: true,
  });
});

test("owner sees system power controls while server admin can toggle bot per guild", async ({
  page,
}) => {
  const ownerWrites = await mockApp(page, true);
  await expect(page.getByRole("group", { name: "ควบคุมบอท Discord" })).toBeVisible();
  await expect(page.getByRole("group", { name: "ควบคุม Voice Service" })).toBeVisible();
  await page.getByRole("button", { name: "รีสตาร์ท" }).first().click();
  await expect(page.getByRole("status")).toContainText("รีสตาร์ทบอท Discord แล้ว");
  expect(ownerWrites.some((w) => w.path === "/api/owner/system/bot" && w.body.action === "restart")).toBe(true);

  const adminWrites = await mockApp(page, false);
  await expect(page.getByRole("group", { name: "ควบคุมบอท Discord" })).toHaveCount(0);
  const toggle = page.getByRole("switch", { name: "เปิดใช้งานนาโอะในเซิร์ฟเวอร์นี้" });
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await toggle.click();
  expect(adminWrites.some((w) => w.path === `/api/guilds/${guildId}/settings` && w.body.enabled === false)).toBe(true);
});
