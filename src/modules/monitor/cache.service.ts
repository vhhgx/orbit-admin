import type { AppDependencies } from "../../types.js";
import { RedisCache } from "../../cache/redis-cache.js";
const names = [
  cache("login_tokens:", "用户信息"), cache("sys_config:", "配置信息"), cache("sys_dict:", "数据字典"), cache("captcha_codes:", "验证码"),
  cache("repeat_submit:", "防重提交"), cache("rate_limit:", "限流处理"), cache("pwd_err_cnt:", "密码错误次数")
];

export class CacheMonitorService {
  constructor(private readonly deps: AppDependencies) {}
  async info(): Promise<Record<string, unknown>> {
    const keys = await this.deps.cache.keys("*");
    let info: Record<string, string> = { redis_version: "memory", used_memory_human: "N/A", connected_clients: "0" };
    let commandStats: Array<Record<string, unknown>> = [];
    if (this.deps.cache instanceof RedisCache) {
      const raw = await this.deps.cache.info();
      info = parseInfo(raw);
      commandStats = Object.entries(info).filter(([key]) => key.startsWith("cmdstat_")).map(([key, value]) => ({ name: key.slice(8), value: /calls=([^,]+)/.exec(value)?.[1] ?? "0" }));
    }
    return { info, dbSize: keys.length, commandStats };
  }
  names(): typeof names { return names; }
  async keys(cacheName: string): Promise<string[]> { return (await this.deps.cache.keys(`${cacheName}*`)).sort(); }
  async value(cacheName: string, cacheKey: string): Promise<Record<string, unknown>> {
    const value = await this.deps.cache.get(cacheKey);
    return { cacheName: cacheName.replaceAll(":", ""), cacheKey: cacheKey.replace(cacheName, ""), cacheValue: value ?? "", remark: "" };
  }
  async clearName(cacheName: string): Promise<void> { const keys = await this.keys(cacheName); if (keys.length) await this.deps.cache.delete(...keys); }
  async clearKey(cacheKey: string): Promise<void> { await this.deps.cache.delete(cacheKey); }
  async clearAll(): Promise<void> {
    const keys = await this.deps.cache.keys("*");
    if (keys.length) await this.deps.cache.delete(...keys);
  }
}
function cache(cacheName: string, remark: string): { cacheName: string; cacheKey: string; cacheValue: string; remark: string } {
  return { cacheName, cacheKey: "", cacheValue: "", remark };
}
function parseInfo(raw: string): Record<string, string> {
  return Object.fromEntries(raw.split("\n").map((line) => line.trim()).filter((line) => line && !line.startsWith("#") && line.includes(":"))
    .map((line) => { const index = line.indexOf(":"); return [line.slice(0, index), line.slice(index + 1)]; }));
}
