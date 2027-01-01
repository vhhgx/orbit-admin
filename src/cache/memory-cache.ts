import type { CacheStore } from "./cache-store.js";

interface Entry {
  value: string;
  expiresAt: number | null;
}

export class MemoryCache implements CacheStore {
  private readonly values = new Map<string, Entry>();

  async get(key: string): Promise<string | null> {
    const entry = this.values.get(key);
    if (!entry) return null;
    if (entry.expiresAt !== null && entry.expiresAt <= Date.now()) {
      this.values.delete(key);
      return null;
    }
    return entry.value;
  }

  async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    this.values.set(key, {
      value,
      expiresAt: ttlSeconds === undefined ? null : Date.now() + ttlSeconds * 1000
    });
  }

  async delete(...keys: string[]): Promise<number> {
    return keys.reduce((count, key) => count + Number(this.values.delete(key)), 0);
  }

  async exists(key: string): Promise<boolean> {
    return (await this.get(key)) !== null;
  }

  async ttl(key: string): Promise<number> {
    const entry = this.values.get(key);
    if (!entry || (await this.get(key)) === null) return -2;
    if (entry.expiresAt === null) return -1;
    return Math.max(0, Math.ceil((entry.expiresAt - Date.now()) / 1000));
  }

  async expire(key: string, ttlSeconds: number): Promise<void> {
    const value = await this.get(key);
    if (value !== null) await this.set(key, value, ttlSeconds);
  }

  async increment(key: string): Promise<number> {
    const current = Number((await this.get(key)) ?? 0) + 1;
    const existingTtl = await this.ttl(key);
    await this.set(key, String(current), existingTtl > 0 ? existingTtl : undefined);
    return current;
  }

  async keys(pattern: string): Promise<string[]> {
    const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("*", ".*");
    const matcher = new RegExp(`^${escaped}$`);
    const result: string[] = [];
    for (const key of this.values.keys()) {
      if ((await this.get(key)) !== null && matcher.test(key)) result.push(key);
    }
    return result;
  }

  async close(): Promise<void> {
    this.values.clear();
  }
}
