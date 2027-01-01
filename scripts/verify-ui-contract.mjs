import { readdir, readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";

const uiRoot = process.env.RUOYI_UI_PATH
  ? resolve(process.env.RUOYI_UI_PATH)
  : resolve(import.meta.dirname, "../web");
const apiBase = (process.env.RUOYI_API_URL ?? "http://127.0.0.1:8081").replace(/\/$/, "");
if (!(await stat(uiRoot).catch(() => null))?.isDirectory()) throw new Error(`Official ruoyi-ui directory not found: ${uiRoot}`);

const files = await walk(resolve(uiRoot, "src"));
const expected = new Set();
for (const file of files.filter((name) => /\.(js|vue)$/.test(name))) {
  const source = await readFile(file, "utf8");
  if (file.includes("/src/api/")) {
    for (const match of source.matchAll(/request\s*\(\s*\{([\s\S]*?)\}\s*\)/g)) {
      const body = match[1] ?? "";
      const url = body.match(/url:\s*([^,\r\n]+)/)?.[1];
      const method = body.match(/method:\s*['"](get|post|put|delete)['"]/)?.[1];
      if (url && method) expected.add(`${method} ${normalizeExpression(url)}`);
    }
  }
  for (const match of source.matchAll(/this\.download\(\s*['"]\/?([^'"]+)['"]/g)) expected.add(`post /${match[1]}`);
  for (const match of source.matchAll(/(?:action|template-action)="(\/[^"?]+)"/g)) expected.add(`post ${match[1]}`);
}

[
  "post /common/upload", "get /common/download", "get /common/download/resource", "get /tool/gen/batchGenCode",
  "get /swagger-ui/index.html", "get /druid/login.html"
].forEach((route) => expected.add(route));

const response = await fetch(`${apiBase}/v3/api-docs`);
if (!response.ok) throw new Error(`OpenAPI request failed: ${response.status}`);
const document = await response.json();
const documented = new Set(Object.entries(document.paths).flatMap(([path, operations]) => Object.keys(operations).map((method) => `${method} ${path}`)));
const canonical = new Set([...documented].map(canonicalRoute));
const missing = [...expected].filter((route) => !canonical.has(canonicalRoute(route))).sort();
if (missing.length) throw new Error(`Missing ${missing.length} official UI routes:\n${missing.join("\n")}`);
console.log(`Verified ${expected.size} official ruoyi-ui request contracts against ${apiBase}.`);

async function walk(directory) {
  const result = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) result.push(...await walk(path));
    else result.push(path);
  }
  return result;
}

function normalizeExpression(expression) {
  return expression.split("+").map((token) => {
    const value = token.trim();
    const literal = value.match(/^['"`]([^'"`]*)['"`]$/)?.[1];
    if (literal !== undefined) return literal;
    const identifier = value.match(/([A-Za-z_$][\w$]*)\s*\)?$/)?.[1] ?? "value";
    return `{${identifier}}`;
  }).join("").replace(/\?.*$/, "");
}

function canonicalRoute(route) {
  return route.replace(/\{[^}]+\}/g, "{}");
}
