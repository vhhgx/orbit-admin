import { expect, test as base } from "@playwright/test";

export const test = base.extend<{ browserDiagnostics: void }>({
  browserDiagnostics: [async ({ page }, use, testInfo) => {
    const failures: string[] = [];

    page.on("console", (message) => {
      if (message.type() === "error") failures.push(`console: ${message.text()}`);
    });
    page.on("pageerror", (error) => failures.push(`pageerror: ${error.message}`));
    page.on("requestfailed", (request) => {
      failures.push(`requestfailed: ${request.method()} ${request.url()} (${request.failure()?.errorText ?? "unknown"})`);
    });
    page.on("response", (response) => {
      if (response.status() >= 500) failures.push(`response: ${response.status()} ${response.request().method()} ${response.url()}`);
    });

    await use();
    if (failures.length > 0) {
      await testInfo.attach("browser-diagnostics", {
        body: Buffer.from(failures.join("\n"), "utf8"),
        contentType: "text/plain"
      });
    }
    expect.soft(failures, "browser console and network diagnostics").toEqual([]);
  }, { auto: true }]
});

export { expect } from "@playwright/test";
