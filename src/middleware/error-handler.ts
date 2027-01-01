import type { Middleware } from "koa";
import { ZodError } from "zod";
import { AppError, ValidationError } from "../shared/errors.js";
import { error } from "../shared/response.js";
import { HttpCode } from "../shared/constants.js";

export const errorHandler: Middleware = async (ctx, next) => {
  try {
    await next();
  } catch (cause) {
    const appError = normalizeError(cause);
    const message = appError.messageKey ? ctx.t(appError.messageKey) : appError.message;
    ctx.deps.logger.warn(
      { err: cause, requestId: ctx.state.requestId, code: appError.code },
      message
    );
    ctx.status = 200;
    ctx.body = error(message, appError.code);
  }
};

function normalizeError(cause: unknown): AppError {
  if (cause instanceof AppError) return cause;
  if (cause instanceof ZodError) {
    return new ValidationError(cause.issues[0]?.message ?? "参数校验失败", cause.issues.map((issue) => ({
      field: issue.path.join("."),
      message: issue.message
    })));
  }
  return cause instanceof Error
    ? new AppError(cause.message)
    : new AppError("系统异常，请联系管理员", HttpCode.ERROR, undefined, "errors.internal");
}
