import type { TenantHub } from "./modules/hosting/hub.js";
import type { Enterprise } from "./modules/hosting/policy.js";
import type { Knex } from "knex";
import type { Logger } from "pino";
import type { AppConfig } from "./config/env.js";
import type { CacheStore } from "./cache/cache-store.js";
import type { JobScheduler } from "./modules/monitor/job-scheduler.js";
import type { Locale } from "./i18n/messages.js";
import type { Translator } from "./i18n/index.js";
import type { AsyncTaskQueue } from "./shared/async-task-queue.js";
import type { Observability } from "./observability/metrics.js";
import type { DataTaskService } from "./modules/system/data-task.service.js";
import type { ChunkUploadService } from "./modules/common/chunk-upload.service.js";

export interface UserRecord {
  user_id: number;
  dept_id: number | null;
  user_name: string;
  nick_name: string;
  user_type: string;
  email: string;
  phonenumber: string;
  sex: string;
  avatar: string;
  password: string;
  status: string;
  del_flag: string;
  login_ip: string;
  login_date: Date | string | null;
  pwd_update_date: Date | string | null;
  create_by: string;
  create_time: Date | string | null;
  update_by: string;
  update_time: Date | string | null;
  remark: string | null;
  dept_name?: string;
  dept_leader?: string;
}

export interface LoginUser {
  userId: number;
  deptId: number | null;
  token: string;
  identityEpoch?: number;
  federated?: boolean;
  loginTime: number;
  expireTime: number;
  ipaddr: string;
  loginLocation: string;
  browser: string;
  os: string;
  permissions: string[];
  roles: string[];
  roleIds: number[];
  user: UserRecord;
}

export interface AppDependencies {
  config: AppConfig;
  enterprise?: Enterprise;
  platform?: TenantHub;
  companyBills?: () => Promise<unknown>;
  db: Knex;
  slaveDb?: Knex;
  cache: CacheStore;
  logger: Logger;
  taskQueue: AsyncTaskQueue;
  eventTimer?: NodeJS.Timeout;
  observability?: Observability;
  files?: import("./modules/common/file.service.js").FileService;
  dataTaskService?: DataTaskService;
  chunkUploadService?: ChunkUploadService;
  jobScheduler?: JobScheduler;
}

declare module "koa" {
  interface Request {
    body?: unknown;
    files?: unknown;
  }

  interface DefaultState {
    requestId: string;
    traceId?: string;
    loginUser?: LoginUser;
  }

  interface DefaultContext {
    deps: AppDependencies;
    locale: Locale;
    t: Translator;
  }
}
