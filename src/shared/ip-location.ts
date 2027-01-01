import type { Logger } from "pino";
import type { AppConfig } from "../config/env.js";

const IP_LOCATION_URL = "https://whois.pconline.com.cn/ipJson.jsp";
const UNKNOWN_LOCATION = "XX XX";

export async function resolveIpLocation(config: AppConfig, ip: string, logger: Logger): Promise<string> {
  const address = normalizeIp(ip);
  if (isInternalIp(address)) return "内网IP";
  if (!config.ADDRESS_ENABLED) return UNKNOWN_LOCATION;
  try {
    const url = new URL(IP_LOCATION_URL);
    url.searchParams.set("ip", address);
    url.searchParams.set("json", "true");
    const response = await fetch(url, { signal: AbortSignal.timeout(3000) });
    if (!response.ok) throw new Error(`IP location request failed with ${response.status}`);
    const source = new TextDecoder("gbk").decode(await response.arrayBuffer());
    const payload = JSON.parse(source) as { pro?: unknown; city?: unknown };
    const province = typeof payload.pro === "string" ? payload.pro : "";
    const city = typeof payload.city === "string" ? payload.city : "";
    return province || city ? `${province} ${city}`.trim() : UNKNOWN_LOCATION;
  } catch (error) {
    logger.error({ err: error, ip: address }, "failed to resolve IP location");
    return UNKNOWN_LOCATION;
  }
}

export function isInternalIp(ip: string): boolean {
  const value = normalizeIp(ip).toLowerCase();
  if (value === "::1" || value === "0:0:0:0:0:0:0:1") return true;
  if (value.startsWith("fc") || value.startsWith("fd") || value.startsWith("fe8") || value.startsWith("fe9") || value.startsWith("fea") || value.startsWith("feb")) return true;
  const parts = value.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  return parts[0] === 10
    || parts[0] === 127
    || (parts[0] === 169 && parts[1] === 254)
    || (parts[0] === 172 && parts[1]! >= 16 && parts[1]! <= 31)
    || (parts[0] === 192 && parts[1] === 168);
}

function normalizeIp(ip: string): string {
  return ip.startsWith("::ffff:") ? ip.slice(7) : ip;
}
