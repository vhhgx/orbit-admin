export const SensitiveType = {
  USERNAME: "USERNAME",
  PASSWORD: "PASSWORD",
  ID_CARD: "ID_CARD",
  PHONE: "PHONE",
  EMAIL: "EMAIL",
  BANK_CARD: "BANK_CARD",
  CAR_LICENSE: "CAR_LICENSE"
} as const;

export type SensitiveType = (typeof SensitiveType)[keyof typeof SensitiveType];
export interface SensitivePolicy { readonly [field: string]: SensitiveType | SensitivePolicy; }

const types = new Set<string>(Object.values(SensitiveType));

export function desensitize(value: string, type: SensitiveType): string {
  if (!value) return "";
  switch (type) {
    case SensitiveType.USERNAME: return value.replace(/(\S)\S(\S*)/, "$1*$2");
    case SensitiveType.PASSWORD: return "*".repeat(value.length);
    case SensitiveType.ID_CARD: return value.replace(/(\d{4})\d{10}(\d{3}[Xx]|\d{4})/, "$1** **** ****$2");
    case SensitiveType.PHONE: return value.replace(/(\d{3})\d{4}(\d{4})/, "$1****$2");
    case SensitiveType.EMAIL: return value.replace(/(^.)[^@]*(@.*$)/, "$1****$2");
    case SensitiveType.BANK_CARD: return value.replace(/\d{15}(\d{3})/, "**** **** **** **** $1");
    case SensitiveType.CAR_LICENSE:
      if (value.length === 7) return `${value.slice(0, 3)}***${value.slice(6)}`;
      if (value.length === 8) return `${value.slice(0, 3)}****${value.slice(7)}`;
      return value;
  }
}

export function serializeSensitive<T>(value: T, policy: SensitivePolicy, isAdmin = false): T {
  if (isAdmin || value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map((item) => serializeSensitive(item, policy)) as T;
  if (typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([field, item]) => {
    const rule = policy[field];
    if (typeof rule === "string" && types.has(rule) && typeof item === "string") return [field, desensitize(item, rule as SensitiveType)];
    if (rule && typeof rule === "object") return [field, serializeSensitive(item, rule)];
    return [field, item];
  })) as T;
}
