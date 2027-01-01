function camelKey(value: string): string {
  return value.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
}

export function toCamel<T>(value: unknown): T {
  if (Array.isArray(value)) return value.map((item) => toCamel(item)) as T;
  if (value instanceof Date || value === null || typeof value !== "object") return value as T;

  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [camelKey(key), toCamel(item)])
  ) as T;
}
