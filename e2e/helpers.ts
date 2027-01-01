import type { Page, APIResponse } from "@playwright/test";
import { expect } from "./fixtures.js";

export async function login(page: Page, username = "admin", password = "admin123"): Promise<string> {
  await page.goto("/login");
  await expect(page.getByPlaceholder("账号")).toBeVisible();
  await page.getByPlaceholder("账号").fill(username);
  await page.getByPlaceholder("密码").fill(password);

  const [loginResponse] = await Promise.all([
    page.waitForResponse((response) => response.url().endsWith("/dev-api/login") && response.request().method() === "POST"),
    page.getByRole("button", { name: "登 录" }).click()
  ]);
  const loginBody = await loginResponse.json() as { code: number; token?: string; msg?: string };
  expect(loginBody, `login failed: ${loginBody.msg ?? "unknown error"}`).toMatchObject({ code: 200, token: expect.any(String) });
  await page.waitForURL(/\/index(?:\?.*)?$/);
  await expect(page.locator(".user-nickname")).toBeVisible();
  return loginBody.token!;
}

export async function expectRuoYiSuccess(response: APIResponse): Promise<Record<string, unknown>> {
  expect(response.ok(), `${response.url()} returned HTTP ${response.status()}`).toBe(true);
  const body = await response.json() as Record<string, unknown>;
  expect(body.code, `${response.url()} failed: ${JSON.stringify(body)}`).toBe(200);
  return body;
}

export function authorization(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}
