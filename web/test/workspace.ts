import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { chromium, type Browser, type Page } from "@playwright/test";
import { preview, type PreviewServer } from "vite";
import { createRuntime } from "../../src/modules/hosting/hub.js";
import type { AppDependencies } from "../../src/types.js";
import { createTestDependencies, closeTestDependencies } from "../../test/helpers.js";

export async function signIn(page: Page, password = "admin123", username = "admin") {
  await page.getByPlaceholder("请输入账号").fill(username);
  await page.getByPlaceholder("请输入密码").fill(password);
  await page.getByRole("button", { name: "进入控制台" }).click();
  await page.waitForURL("**/index");
}

export async function workspaceTest(run: (deps: AppDependencies, newPage: (isolated?: boolean) => Promise<Page>) => Promise<void>, hosted = false) {
  const directory = await mkdtemp(join(tmpdir(), "rh-browser-"));
  const deps = await createTestDependencies({
    HOSTED_ENABLED: String(hosted), HOSTED_ROOT: join(directory, "tenants"),
    PROFILE_PATH: join(directory, "root"), RELEASE_ROOT: join(directory, "archives"), CAPTCHA_ENABLED: "false"
  });
  const backend = createServer(await createRuntime(deps)).listen(0, "127.0.0.1");
  let ui: PreviewServer | undefined;
  let browser: Browser | undefined;
  const errors: string[] = [];
  try {
    await once(backend, "listening");
    const address = backend.address();
    assert(address && typeof address !== "string");
    ui = await preview({
      configFile: false, root: resolve(import.meta.dirname, ".."),
      preview: {
        host: "127.0.0.1", port: 0,
        proxy: { "/dev-api": { target: "http://127.0.0.1:" + address.port, rewrite: path => path.slice(8) } }
      }
    });
    const origin = ui.resolvedUrls?.local[0];
    assert(origin);
    const executablePath = process.env.CHROME_BIN || (existsSync("/usr/bin/google-chrome") ? "/usr/bin/google-chrome" : undefined);
    browser = await chromium.launch(executablePath ? { executablePath } : {});
    const context = await browser.newContext({ baseURL: origin, viewport: { width: 1440, height: 960 } });
    await context.route("**/*", route => route.request().url().startsWith(origin) ? route.continue() : route.abort());
    const newPage = async (isolated = false) => {
      const workspace = isolated ? await browser!.newContext({ baseURL: origin, viewport: { width: 390, height: 844 } }) : context;
      if (isolated) await workspace.route("**/*", route => route.request().url().startsWith(origin) ? route.continue() : route.abort());
      const page = await workspace.newPage();
      page.on("pageerror", error => { errors.push(error.message); });
      page.setDefaultTimeout(9000);
      return page;
    };
    try {
      await run(deps, newPage);
      assert.deepEqual(errors, []);
    } catch (err) {
      for (const [i, page] of browser.contexts().flatMap(c => c.pages()).entries()) {
        if (process.env.SCREEN_DIR) await page.screenshot({ path: join(process.env.SCREEN_DIR, "error-" + i + ".png") });
        console.warn(page.url(), (await page.locator("[role=alert]").allTextContents()).join(" "));
      }
      throw err;
    }
  } finally {
    await browser?.close();
    await ui?.close();
    backend.close();
    await deps.platform?.close();
    await closeTestDependencies(deps);
    await rm(directory, { recursive: true, force: true });
  }
}
