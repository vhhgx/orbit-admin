import type { Middleware } from "koa";
import { messages, type Locale, type MessageKey } from "./messages.js";

export type Translator = (key: MessageKey, variables?: Readonly<Record<string, string | number>>) => string;

export const i18n: Middleware = async (ctx, next) => {
  ctx.locale = selectLocale(ctx.get("accept-language"));
  ctx.t = createTranslator(ctx.locale);
  await next();
};

export function selectLocale(acceptLanguage: string): Locale {
  const requested = acceptLanguage.split(",").map((part) => part.trim().split(";")[0]?.toLowerCase());
  return requested.some((locale) => locale === "en" || locale?.startsWith("en-")) ? "en" : "zh-CN";
}

export function createTranslator(locale: Locale): Translator {
  return (key, variables = {}) => {
    const template: string = messages[locale][key];
    return template.replace(/\{(\w+)\}/g, (placeholder, name: string) => String(variables[name] ?? placeholder));
  };
}
