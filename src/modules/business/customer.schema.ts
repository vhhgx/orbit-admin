import { z } from "zod";

const optionalText = (maximum: number) => z.string().trim().max(maximum).nullish();

export const customerQuerySchema = z.object({
  ids: z.preprocess(v => typeof v === "string" ? v.split(",") : v, z.array(z.coerce.number().int().positive()).min(1).max(10000)).optional(),
  pageNum: z.coerce.number().int().positive().optional(),
  pageSize: z.coerce.number().int().min(1).max(10000).optional(),
  orderByColumn: z.string().optional(),
  isAsc: z.enum(["asc", "desc", "ascending", "descending"]).optional(),
  customerName: z.string().trim().max(100).optional(),
  contactName: z.string().trim().max(50).optional(),
  phone: z.string().trim().max(20).optional(),
  status: z.enum(["0", "1"]).optional(),
  beginTime: z.coerce.date().optional(),
  endTime: z.coerce.date().optional()
});

export const createCustomerSchema = z.object({
  deptId: z.coerce.number().int().positive().optional(),
  customerName: z.string().trim().min(1, "客户名称不能为空").max(100),
  contactName: optionalText(50),
  phone: optionalText(20),
  email: z.string().trim().email("邮箱格式不正确").max(100).nullish().or(z.literal("")),
  status: z.enum(["0", "1"]).default("0"),
  remark: optionalText(500)
});

export const updateCustomerSchema = createCustomerSchema.partial().extend({ revision: z.coerce.number().int().positive().optional(), customerId: z.coerce.number().int().positive() });
export const customerIdSchema = z.coerce.number().int().positive();
export type CreateCustomerInput = z.infer<typeof createCustomerSchema>;
export type UpdateCustomerInput = z.infer<typeof updateCustomerSchema>;
