import "dotenv/config";
import { z } from "zod";

const booleanValue = z
  .union([z.boolean(), z.string()])
  .transform((value) => value === true || value === "true");

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  HOST: z.string().default("0.0.0.0"),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  LOG_LEVEL: z.string().default("info"),
  OIDC_ISSUER: z.string().max(512).default(""),
  OIDC_CLIENT_ID: z.string().default(""),
  OIDC_CLIENT_SECRET: z.string().default(""),
  OIDC_REDIRECT_URI: z.string().default(""),
  WORK_WEBHOOK_URL: z.string().default(""),
  WORK_WEBHOOK_SECRET: z.string().default(""),
  STATIC_WEB_ROOT: z.string().default(""),
  SUPPORT_PUBLIC_KEY_FILE: z.string().default(""),
  SUPPORT_COMPONENT_PATH: z.string().default(""),
  RELEASE_ROOT: z.string().default("./data/delivery"),
  BILLING_WEBHOOK_SECRET: z.string().default(""),
  HOSTED_ENABLED: booleanValue.default(false),
  HOSTED_ROOT: z.string().default("./data/enterprises"),
  DB_CLIENT: z.enum(["mysql2", "better-sqlite3"]).default("better-sqlite3"),
  DB_HOST: z.string().default("127.0.0.1"),
  DB_PORT: z.coerce.number().int().default(3306),
  DB_NAME: z.string().default("ry_vue"),
  DB_USER: z.string().default("ruoyi"),
  DB_PASSWORD: z.string().default("ruoyi"),
  DB_SERVER_PUBLIC_KEY_FILE: z.string().default(""),
  DB_SSL_CA_FILE: z.string().default(""),
  DB_SLAVE_SERVER_PUBLIC_KEY_FILE: z.string().default(""),
  DB_SLAVE_SSL_CA_FILE: z.string().default(""),
  DB_FILENAME: z.string().default("./data/orbit-admin.sqlite"),
  DB_POOL_MIN: z.coerce.number().int().min(0).default(2),
  DB_POOL_MAX: z.coerce.number().int().min(1).default(20),
  DB_SLAVE_ENABLED: booleanValue.default(false),
  DB_SLAVE_HOST: z.string().default(""),
  DB_SLAVE_PORT: z.coerce.number().int().default(3306),
  DB_SLAVE_NAME: z.string().default(""),
  DB_SLAVE_USER: z.string().default(""),
  DB_SLAVE_PASSWORD: z.string().default(""),
  CACHE_DRIVER: z.enum(["redis", "memory"]).default("memory"),
  REDIS_HOST: z.string().default("127.0.0.1"),
  REDIS_PORT: z.coerce.number().int().default(6379),
  REDIS_PASSWORD: z.string().default(""),
  REDIS_DB: z.coerce.number().int().min(0).default(0),
  REDIS_FASTJSON2_COMPAT_ENABLED: booleanValue.default(false),
  REDIS_SERIALIZATION_MODE: z.enum(["json", "fastjson2"]).default("json"),
  CACHE_ALLOW_CLEAR_ALL: booleanValue.default(false),
  JWT_SECRET: z.string().min(16).default("abcdefghijklmnopqrstuvwxyz"),
  TOKEN_EXPIRE_MINUTES: z.coerce.number().int().positive().default(30),
  CAPTCHA_ENABLED: booleanValue.default(true),
  CAPTCHA_TYPE: z.enum(["math", "char"]).default("math"),
  REGISTER_ENABLED: booleanValue.default(false),
  ADDRESS_ENABLED: booleanValue.default(false),
  PASSWORD_MAX_RETRY: z.coerce.number().int().positive().default(5),
  PASSWORD_LOCK_MINUTES: z.coerce.number().int().positive().default(10),
  REHEARSAL_MODE: z.enum(["true", "false"]).default("false").transform(v => v === "true"),
  SCHEDULER_STORE: z.enum(["ram", "jdbc"]).default("ram"),
  SCHEDULER_CLUSTER_CHECKIN_MS: z.coerce.number().int().min(1000).default(15000),
  SCHEDULER_MISFIRE_THRESHOLD_MS: z.coerce.number().int().min(0).default(12000),
  SCHEDULER_MAX_MISFIRES: z.coerce.number().int().positive().default(10),
  PROFILE_PATH: z.string().default("./uploads"),
  FILE_STORAGE_DRIVER: z.enum(["local", "s3"]).default("local"),
  S3_ENDPOINT: z.string().default(""),
  S3_REGION: z.string().default("us-east-1"),
  S3_BUCKET: z.string().default("ruoyi"),
  S3_PREFIX: z.string().default(""),
  S3_ACCESS_KEY_ID: z.string().default(""),
  S3_SECRET_ACCESS_KEY: z.string().default(""),
  S3_FORCE_PATH_STYLE: booleanValue.default(true),
  S3_AUTO_CREATE_BUCKET: booleanValue.default(false),
  FILE_UPLOAD_CHUNK_SIZE_MB: z.coerce.number().int().min(1).max(50).default(5),
  FILE_UPLOAD_MAX_SIZE_MB: z.coerce.number().int().min(10).max(4096).default(2048),
  FILE_UPLOAD_SESSION_RETENTION_HOURS: z.coerce.number().int().positive().default(24),
  REFERER_ENABLED: booleanValue.default(false),
  REFERER_ALLOWED_DOMAINS: z.string().default("localhost,127.0.0.1"),
  GEN_ROOT: z.string().default("./generated"),
  GEN_ALLOW_OVERWRITE: booleanValue.default(false),
  DRUID_LOGIN_USERNAME: z.string().default("ruoyi"),
  DRUID_LOGIN_PASSWORD: z.string().default("123456"),
  DRUID_RESET_ENABLED: booleanValue.default(true),
  METRICS_ENABLED: booleanValue.default(true),
  METRICS_BEARER_TOKEN: z.string().default(""),
  OTEL_ENABLED: booleanValue.default(false),
  OTEL_SERVICE_NAME: z.string().default("orbit-admin"),
  OTEL_EXPORTER_OTLP_ENDPOINT: z.string().url().default("http://127.0.0.1:4318/v1/traces"),
  OTEL_EXPORT_TIMEOUT_MS: z.coerce.number().int().positive().default(3000),
  OTEL_SAMPLE_RATIO: z.coerce.number().min(0).max(1).default(0.1),
  DATA_TASK_WORKERS_ENABLED: booleanValue.default(true),
  DATA_TASK_CHUNK_SIZE: z.coerce.number().int().min(10).max(5000).default(500),
  DATA_TASK_RETENTION_HOURS: z.coerce.number().int().positive().default(72),
  DATA_TASK_CLEANUP_INTERVAL_MINUTES: z.coerce.number().int().positive().default(60),
  DATA_TASK_MAX_FILE_SIZE_MB: z.coerce.number().int().min(10).max(2048).default(200)
});

export type AppConfig = z.infer<typeof schema>;

export function loadConfig(source: NodeJS.ProcessEnv = process.env): AppConfig {
  if (source.NODE_ENV === "production") {
    const secret = source.JWT_SECRET?.trim();
    if (!secret || secret.length < 32 || secret === "change-this-secret-before-production") {
      throw new Error("生产环境必须设置独立的 JWT_SECRET（至少 32 个字符），禁止使用示例密钥");
    }
  }
  const config = schema.parse(source);
  if (config.REHEARSAL_MODE) {
    // Local operations can be exercised on a restored copy without reusing live integrations.
    Object.assign(config, {
      CACHE_DRIVER: "memory", DB_SLAVE_ENABLED: false, ADDRESS_ENABLED: false, OTEL_ENABLED: false,
      WORK_WEBHOOK_URL: "", WORK_WEBHOOK_SECRET: "", BILLING_WEBHOOK_SECRET: "",
      OIDC_ISSUER: "", OIDC_CLIENT_ID: "", OIDC_CLIENT_SECRET: "", OIDC_REDIRECT_URI: ""
    });
  }
  return config;
}
