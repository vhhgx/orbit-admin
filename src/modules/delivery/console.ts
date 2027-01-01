import type { RequestListener } from "node:http";
import { createReadStream } from "node:fs";
import { lstat, realpath } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";

const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".ico": "image/x-icon",
  ".woff": "font/woff", ".woff2": "font/woff2"
};

// One offline origin, mirroring the development proxy. Serve only Vite's public output.
export async function serveConsole(api: RequestListener, directory: string): Promise<RequestListener> {
  if (!directory) return api;
  const root = await realpath(resolve(directory));
  if (!(await lstat(join(root, "index.html"))).isFile()) throw new Error("控制台入口文件无效");
  return (req, res) => {
    const path = (req.url ?? "").split("?")[0] ?? "";
    if (path === "/dev-api" || path.startsWith("/dev-api/")) {
      req.url = req.url!.slice(8) || "/";
      if (!req.url.startsWith("/")) req.url = "/" + req.url;
      return api(req, res);
    }
    if (/^\/(?:health$|druid(?:\/|$)|swagger-ui(?:\.html$|\/)|v3\/api-docs$)/.test(path)) return api(req, res);
    function missing() { res.writeHead(404, { "Content-Type": "text/plain", "X-Content-Type-Options": "nosniff" }); res.end("Not found"); }
    if (req.method !== "GET" && req.method !== "HEAD") return api(req, res);
    // Preserve direct API clients, including the official frontend. A browser navigation
    // to /system/user or /business/customer must still receive the SPA entry point.
    const html = req.headers.accept?.includes("text/html");
    const legacy = /^\/(?:system|business|monitor|tool|test|auth|platform|company|atelier|t|common)(?:\/|$)/.test(path);
    if ((!html && legacy) || /^\/(?:profile\/.+|captchaImage|getInfo|getRouters|monitor\/metrics)$/.test(path)) return api(req, res);
    if (legacy) res.setHeader("Vary", "Accept");
    const asset = /^\/assets\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(path);
    if (!asset && path !== "/index.html" && (path.startsWith("/assets/") || !/^\/[a-zA-Z0-9_/\-%]*$/.test(path))) return missing();
    const file = join(root, asset ? path.slice(1) : "index.html");
    const type = types[extname(file)];
    if (!type || (asset && extname(file) === ".html")) return missing();
    void (async () => {
      const stats = await lstat(file);
      if (!stats.isFile() || await realpath(file) !== file) return missing();
      res.setHeader("Content-Type", type);
      res.setHeader("Content-Length", stats.size);
      res.setHeader("Cache-Control", asset ? "public, max-age=31536000, immutable" : "no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Referrer-Policy", "same-origin");
      res.setHeader("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; object-src 'none'; frame-ancestors 'self'; base-uri 'none'");
      if (req.method === "HEAD") return res.end();
      await pipeline(createReadStream(file), res);
    })().catch(() => { if (!res.headersSent && !res.destroyed) missing(); else res.destroy(); });
  };
}
