import { createReadStream } from "node:fs";
import { join } from "node:path";
import Router from "@koa/router";
import swaggerUi from "swagger-ui-dist";
import { openApiDocument } from "./openapi.js";

export function createSwaggerRouter(): Router {
  const router = new Router();
  const assets = swaggerUi.getAbsoluteFSPath();
  router.get("/v3/api-docs", (ctx) => {
    const doc = openApiDocument();
    ctx.body = ctx.deps.config.STATIC_WEB_ROOT ? { ...doc, servers: [{ url: "/dev-api" }] } : doc;
  });
  const index: import("koa").Middleware = (ctx) => {
    ctx.type = "text/html";
    ctx.body = `<!doctype html><html><head><meta charset="utf-8"><title>RuoYi API</title><link rel="stylesheet" href="/swagger-ui/swagger-ui.css"></head><body><div id="swagger-ui"></div><script src="/swagger-ui/swagger-ui-bundle.js"></script><script>SwaggerUIBundle({url:'/v3/api-docs',dom_id:'#swagger-ui',persistAuthorization:false,validatorUrl:null,displayRequestDuration:true});</script></body></html>`;
  };
  router.get("/swagger-ui.html", index);
  router.get("/swagger-ui/index.html", index);
  router.get("/swagger-ui/:asset", (ctx) => {
    const asset = String(ctx.params.asset);
    if (!new Set(["swagger-ui.css", "swagger-ui-bundle.js", "swagger-ui-standalone-preset.js"]).has(asset)) {
      ctx.status = 404;
      ctx.type = "text/plain";
      ctx.body = "Not Found";
      return;
    }
    ctx.type = asset.endsWith(".css") ? "text/css" : "application/javascript";
    ctx.body = createReadStream(join(assets, asset));
  });
  return router;
}
