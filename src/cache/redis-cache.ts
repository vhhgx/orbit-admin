import { Redis } from "ioredis";
import type { AppConfig } from "../config/env.js";
import type { CacheStore } from "./cache-store.js";
import { FastJson2RedisCodec } from "./fastjson2-compat.js";

export class RedisCache implements CacheStore {
  private readonly client: Redis;
  private readonly codec: FastJson2RedisCodec | null;

  constructor(config: AppConfig) {
    this.codec = config.REDIS_FASTJSON2_COMPAT_ENABLED || config.REDIS_SERIALIZATION_MODE === "fastjson2"
      ? new FastJson2RedisCodec(config.REDIS_SERIALIZATION_MODE === "fastjson2")
      : null;
    this.client = new Redis({
      host: config.REDIS_HOST,
      port: config.REDIS_PORT,
      db: config.REDIS_DB,
      password: config.REDIS_PASSWORD || undefined,
      maxRetriesPerRequest: 2,
      lazyConnect: true
    });
  }

  async connect(): Promise<void> {
    if (this.client.status === "wait") await this.client.connect();
  }

  async get(key: string): Promise<string | null> {
    const value = await this.client.get(key);
    return value === null || !this.codec ? value : this.codec.decode(key, value);
  }
  async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    const encoded = this.codec ? this.codec.encode(key, value) : value;
    if (ttlSeconds === undefined) await this.client.set(key, encoded);
    else await this.client.set(key, encoded, "EX", ttlSeconds);
  }
  async delete(...keys: string[]): Promise<number> { return keys.length ? this.client.del(...keys) : 0; }
  async exists(key: string): Promise<boolean> { return (await this.client.exists(key)) > 0; }
  async ttl(key: string): Promise<number> { return this.client.ttl(key); }
  async expire(key: string, ttlSeconds: number): Promise<void> { await this.client.expire(key, ttlSeconds); }
  async increment(key: string): Promise<number> { return this.client.incr(key); }
  async keys(pattern: string): Promise<string[]> {
    const found: string[] = [];
    let cursor = "0";
    do {
      const [next, keys] = await this.client.scan(cursor, "MATCH", pattern, "COUNT", 200);
      cursor = next;
      found.push(...keys);
    } while (cursor !== "0");
    return found;
  }
  async close(): Promise<void> { await this.client.quit(); }
  async info(): Promise<string> { return this.client.info(); }
}
