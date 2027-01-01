import { z } from "zod";

export function requiredText(requiredMessage: string, max: number, maxMessage: string): z.ZodString {
  return z.string({ error: requiredMessage })
    .refine((value) => value.trim().length > 0, requiredMessage)
    .max(max, maxMessage);
}

export function requiredInteger(requiredMessage: string): z.ZodCoercedNumber<unknown> {
  return z.coerce.number({ error: requiredMessage }).int(requiredMessage);
}

export function optionalText(max: number, maxMessage: string): z.ZodOptional<z.ZodString> {
  return z.string().max(max, maxMessage).optional();
}

export function optionalEmail(max: number, maxMessage: string): z.ZodOptional<z.ZodString> {
  return z.string({ error: "邮箱格式不正确" })
    .max(max, maxMessage)
    .refine((value) => value === "" || z.email().safeParse(value).success, "邮箱格式不正确")
    .optional();
}
