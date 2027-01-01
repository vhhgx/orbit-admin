import Koa from "koa";
import type { Middleware } from "koa";
import Router from "@koa/router";
import cors from "@koa/cors";
import helmet from "koa-helmet";
import { koaBody } from "koa-body";
import pino from "pino";
import type { AppDependencies } from "./types.js";
import { loadConfig, type AppConfig } from "./config/env.js";
import { createDatabase } from "./database/database.js";
import { MemoryCache } from "./cache/memory-cache.js";
import { RedisCache } from "./cache/redis-cache.js";
import { errorHandler } from "./middleware/error-handler.js";
import { requestContext } from "./middleware/request-context.js";
import { createAuthRouter } from "./modules/auth/auth.routes.js";
import { AuthService } from "./modules/auth/auth.service.js";
import { UserService } from "./modules/system/user.service.js";
import { createUserRouter } from "./modules/system/user.routes.js";
import { RoleService } from "./modules/system/role.service.js";
import { createRoleRouter } from "./modules/system/role.routes.js";
import { MenuService } from "./modules/system/menu.service.js";
import { createMenuRouter } from "./modules/system/menu.routes.js";
import { DeptService } from "./modules/system/dept.service.js";
import { createDeptRouter } from "./modules/system/dept.routes.js";
import { PostService } from "./modules/system/post.service.js";
import { createPostRouter } from "./modules/system/post.routes.js";
import { DictService } from "./modules/system/dict.service.js";
import { createDictRouters } from "./modules/system/dict.routes.js";
import { ConfigService } from "./modules/system/config.service.js";
import { createConfigRouter } from "./modules/system/config.routes.js";
import { NoticeService } from "./modules/system/notice.service.js";
import { createNoticeRouter } from "./modules/system/notice.routes.js";
import { operationLog } from "./middleware/operation-log.js";
import { LogService } from "./modules/monitor/log.service.js";
import { createLogRouters } from "./modules/monitor/log.routes.js";
import { OnlineService } from "./modules/monitor/online.service.js";
import { createOnlineRouter } from "./modules/monitor/online.routes.js";
import { CacheMonitorService } from "./modules/monitor/cache.service.js";
import { createCacheRouter } from "./modules/monitor/cache.routes.js";
import { createServerRouter } from "./modules/monitor/server.routes.js";
import { FileService } from "./modules/common/file.service.js";
import { createCommonRouter, createProfileResourceRouter } from "./modules/common/common.routes.js";
import { ProfileService } from "./modules/system/profile.service.js";
import { createProfileRouter } from "./modules/system/profile.routes.js";
import { JobService } from "./modules/monitor/job.service.js";
import { createJobRouters } from "./modules/monitor/job.routes.js";
import { GeneratorService } from "./modules/generator/generator.service.js";
import { createGeneratorRouter } from "./modules/generator/generator.routes.js";
import { createSwaggerRouter } from "./modules/tool/swagger.routes.js";
import { createTestRouter } from "./modules/tool/test.routes.js";
import { xssFilter } from "./middleware/xss.js";
import { refererFilter } from "./middleware/referer.js";
import { DatabaseMonitor } from "./modules/monitor/database-monitor.js";
import { createDruidRouter } from "./modules/monitor/druid.routes.js";
import { error, successWith } from "./shared/response.js";
import { HttpCode } from "./shared/constants.js";
import { i18n } from "./i18n/index.js";
import { AsyncTaskQueue } from "./shared/async-task-queue.js";
import { registerOpenApiRoutes } from "./modules/tool/openapi.js";
import { recordMultipartFile } from "./shared/multipart.js";
import { dateSerialization } from "./middleware/date-serialization.js";
import { AppError } from "./shared/errors.js";
import { Observability } from "./observability/metrics.js";
import { createMetricsRouter } from "./modules/monitor/metrics.routes.js";
import { DataTaskService } from "./modules/system/data-task.service.js";
import { createDataTaskRouter } from "./modules/system/data-task.routes.js";
import { MeteredStorage, tenantPolicy } from "./modules/hosting/policy.js";
import { createSupportRouter } from "./modules/delivery/support.routes.js";
import { createReleaseRouter } from "./modules/delivery/release.routes.js";
import { createDirectoryRouter } from "./modules/identity/identity.routes.js";
import { createWorkRouter } from "./modules/work/work.routes.js";
import { createHostingRouter } from "./modules/hosting/hosting.routes.js";
import { createAtelierRouter } from "./modules/atelier/atelier.routes.js";
import { modules, moduleGuard } from "./modules/atelier/modules.js";
import { ChunkUploadService } from "./modules/common/chunk-upload.service.js";

export function createDependencies(config: AppConfig = loadConfig()): AppDependencies {
  const logger = pino({ level: config.LOG_LEVEL });
  const db = createDatabase(config);
  const cache = config.CACHE_DRIVER === "redis" ? new RedisCache(config) : new MemoryCache();
  const taskQueue = new AsyncTaskQueue(logger);
  const dependencies: AppDependencies = {
    config,
    db,
    cache,
    logger,
    taskQueue,
    observability: new Observability(config, db, cache, taskQueue)
  };
  if (config.DB_SLAVE_ENABLED) {
    dependencies.slaveDb = createDatabase({
      ...config,
      DB_SERVER_PUBLIC_KEY_FILE: config.DB_SLAVE_SERVER_PUBLIC_KEY_FILE,
      DB_SSL_CA_FILE: config.DB_SLAVE_SSL_CA_FILE || config.DB_SSL_CA_FILE,
      DB_HOST: config.DB_SLAVE_HOST || config.DB_HOST,
      DB_PORT: config.DB_SLAVE_PORT,
      DB_NAME: config.DB_SLAVE_NAME || config.DB_NAME,
      DB_USER: config.DB_SLAVE_USER || config.DB_USER,
      DB_PASSWORD: config.DB_SLAVE_PASSWORD || config.DB_PASSWORD
    });
  }
  return dependencies;
}

export function createApp(deps: AppDependencies = createDependencies()): Koa {
  const app = new Koa();
  app.proxy = true;
  app.context.deps = deps;
  const databaseMonitor = new DatabaseMonitor(deps.db);

  deps.observability ??= new Observability(deps.config, deps.db, deps.cache, deps.taskQueue);
  app.use(deps.observability.middleware());
  app.use(requestContext);
  app.use(errorHandler);
  app.use(dateSerialization);
  app.use(i18n);
  app.use(async (ctx, next) => {
    const started = performance.now();
    let failed = false;
    try { await next(); } catch (error) { failed = true; throw error; } finally {
      databaseMonitor.recordWeb(ctx.path, performance.now() - started, failed || (typeof (ctx.body as { code?: unknown } | undefined)?.code === "number" && Number((ctx.body as { code: number }).code) >= 500));
    }
  });
  const securityHeaders = helmet as unknown as (options?: Record<string, unknown>) => Middleware;
  app.use(securityHeaders({ contentSecurityPolicy: false }));
  app.use(cors({ exposeHeaders: ["X-Request-Id", "X-Trace-Id", "Content-Disposition"] }));
  app.use(refererFilter);
  const authService = new AuthService(deps);
  if (deps.enterprise) app.use(tenantPolicy(deps.enterprise, authService));
  const bodyParser = koaBody({
    multipart: true,
    jsonLimit: "2mb",
    formLimit: "2mb",
    formidable: {
      allowEmptyFiles: true,
      minFileSize: 0,
      maxFileSize: 10 * 1024 * 1024,
      maxTotalFileSize: 20 * 1024 * 1024,
      onFileBegin: (_name, file) => recordMultipartFile(file)
    },
    onError: (cause) => {
      const code = Number((cause as Error & { code?: unknown }).code);
      if (code === 1009 || code === 1016) throw new AppError("Maximum upload size exceeded");
      throw cause;
    }
  }) as unknown as Middleware;
  app.use(async (ctx, next) => {
    if ((ctx.method === "POST" && ctx.path === "/system/dataTask/user/import") || isRawChunkUpload(ctx)) await next();
    else await bodyParser(ctx, next);
  });
  app.use(xssFilter);
  app.use(operationLog);

  const router = new Router();
  router.get("/health", async (ctx) => {
    await deps.db.raw("select 1 as ok");
    ctx.body = successWith({ status: "UP" });
  });
  if (deps.config.METRICS_ENABLED) {
    const metricsRouter = createMetricsRouter(authService, deps.observability, deps.config);
    router.use(metricsRouter.routes(), metricsRouter.allowedMethods());
  }
  const swaggerRouter = createSwaggerRouter();
  router.use(swaggerRouter.routes(), swaggerRouter.allowedMethods());
  const fileService = new FileService(deps.config, deps.enterprise ? new MeteredStorage(deps.config.PROFILE_PATH, deps.enterprise) : undefined);
  deps.files = fileService;
  const chunkUploadService = new ChunkUploadService(deps.db, fileService, deps.config);
  deps.chunkUploadService = chunkUploadService;
  const profileResourceRouter = createProfileResourceRouter(fileService);
  router.use(profileResourceRouter.routes(), profileResourceRouter.allowedMethods());
  const authRouter = createAuthRouter(authService);
  router.use(authRouter.routes(), authRouter.allowedMethods());
  const deptService = new DeptService(deps);
  const profileRouter = createProfileRouter(authService, new ProfileService(deps, fileService));
  router.use(profileRouter.routes(), profileRouter.allowedMethods());
  const userService = new UserService(deps);
  const userRouter = createUserRouter(authService, userService, deptService);
  router.use(userRouter.routes(), userRouter.allowedMethods());
  const dataTaskService = new DataTaskService(deps, fileService, userService);
  deps.dataTaskService = dataTaskService;
  const dataTaskRouter = createDataTaskRouter(authService, dataTaskService, deps.config);
  router.use(dataTaskRouter.routes(), dataTaskRouter.allowedMethods());
  const support = createSupportRouter(deps, authService);
  router.use(support.routes(), support.allowedMethods());
  const releases = createReleaseRouter(deps, authService);
  router.use(releases.routes(), releases.allowedMethods());
  const directory = createDirectoryRouter(deps, authService);
  router.use(directory.routes(), directory.allowedMethods());
  const work = createWorkRouter(deps, authService);
  router.use(work.routes(), work.allowedMethods());
  const hosting = createHostingRouter(deps, authService);
  router.use(hosting.routes(), hosting.allowedMethods());
  const atelier = createAtelierRouter(deps, authService);
  router.use(atelier.routes(), atelier.allowedMethods());
  for (const item of modules) {
    const business = item.create(deps, authService);
    router.use(item.endpoint, moduleGuard(item.id));
    router.use(business.routes(), business.allowedMethods());
  }
  const roleRouter = createRoleRouter(authService, new RoleService(deps));
  router.use(roleRouter.routes(), roleRouter.allowedMethods());
  const menuRouter = createMenuRouter(authService, new MenuService(deps));
  router.use(menuRouter.routes(), menuRouter.allowedMethods());
  const deptRouter = createDeptRouter(authService, deptService);
  router.use(deptRouter.routes(), deptRouter.allowedMethods());
  const postRouter = createPostRouter(authService, new PostService(deps));
  router.use(postRouter.routes(), postRouter.allowedMethods());
  for (const dictRouter of createDictRouters(authService, new DictService(deps))) {
    router.use(dictRouter.routes(), dictRouter.allowedMethods());
  }
  const configRouter = createConfigRouter(authService, new ConfigService(deps));
  router.use(configRouter.routes(), configRouter.allowedMethods());
  const noticeRouter = createNoticeRouter(authService, new NoticeService(deps));
  router.use(noticeRouter.routes(), noticeRouter.allowedMethods());
  for (const logRouter of createLogRouters(authService, new LogService(deps))) {
    router.use(logRouter.routes(), logRouter.allowedMethods());
  }
  const onlineRouter = createOnlineRouter(authService, new OnlineService(deps));
  router.use(onlineRouter.routes(), onlineRouter.allowedMethods());
  const cacheRouter = createCacheRouter(authService, new CacheMonitorService(deps));
  router.use(cacheRouter.routes(), cacheRouter.allowedMethods());
  const serverRouter = createServerRouter(authService);
  router.use(serverRouter.routes(), serverRouter.allowedMethods());
  if (deps.config.NODE_ENV !== "production" || deps.config.DRUID_LOGIN_PASSWORD.length >= 12) {
    const druidRouter = createDruidRouter(authService, databaseMonitor);
    router.use(druidRouter.routes(), druidRouter.allowedMethods());
  }
  for (const jobRouter of createJobRouters(authService, new JobService(deps))) {
    router.use(jobRouter.routes(), jobRouter.allowedMethods());
  }
  const generatorRouter = createGeneratorRouter(authService, new GeneratorService(deps));
  router.use(generatorRouter.routes(), generatorRouter.allowedMethods());
  const testRouter = createTestRouter(authService);
  router.use(testRouter.routes(), testRouter.allowedMethods());
  const commonRouter = createCommonRouter(authService, fileService, chunkUploadService);
  router.use(commonRouter.routes(), commonRouter.allowedMethods());

  registerOpenApiRoutes(router.stack);
  app.use(router.routes());
  app.use(router.allowedMethods());
  app.use(async (ctx) => {
    ctx.status = 200;
    const matched = router.match(ctx.path, ctx.method);
    if (!matched.route && matched.path.some((layer) => layer.methods.length > 0)) {
      if (!isPermitAll(ctx.method, ctx.path)) {
        ctx.state.loginUser = await authService.resolveAuthorization(ctx.get("authorization"));
      }
      ctx.body = error(`Request method '${ctx.method}' is not supported`);
      return;
    }
    ctx.body = error(ctx.t("errors.routeNotFound", { method: ctx.method, path: ctx.path }), HttpCode.NOT_FOUND);
  });
  return app;
}

function isRawChunkUpload(ctx: { method: string; path: string }): boolean {
  return ctx.method === "PUT" && /^\/common\/upload\/chunk\/[^/]+\/\d+$/.test(ctx.path);
}

function isPermitAll(method: string, path: string): boolean {
  if (["/login", "/register", "/captchaImage", "/swagger-ui.html", "/v3/api-docs", "/health"].includes(path)) return true;
  if (path.startsWith("/swagger-ui/") || path.startsWith("/druid/")) return true;
  return method === "GET" && (path === "/" || path.startsWith("/profile/") || /\.(?:html|css|js)$/.test(path));
}
