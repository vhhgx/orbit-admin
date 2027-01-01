import { HttpCode } from "./constants.js";
import type { MessageKey } from "../i18n/messages.js";

export class AppError extends Error {
  constructor(
    message: string,
    public readonly code: number = HttpCode.ERROR,
    public readonly details?: unknown,
    public readonly messageKey?: MessageKey
  ) {
    super(message);
    this.name = "AppError";
  }
}

export class ValidationError extends AppError {
  constructor(message = "参数校验失败", details?: unknown, messageKey: MessageKey | undefined = message === "参数校验失败" ? "errors.validation" : undefined) {
    super(message, HttpCode.ERROR, details, messageKey);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = "认证失败，无法访问系统资源", messageKey: MessageKey | undefined = message === "认证失败，无法访问系统资源" ? "errors.unauthorized" : undefined) {
    super(message, HttpCode.UNAUTHORIZED, undefined, messageKey);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = "没有权限，请联系管理员授权", messageKey: MessageKey | undefined = message === "没有权限，请联系管理员授权" ? "errors.forbidden" : undefined) {
    super(message, HttpCode.FORBIDDEN, undefined, messageKey);
  }
}

export class NotFoundError extends AppError {
  constructor(message = "资源不存在", messageKey: MessageKey | undefined = message === "资源不存在" ? "errors.notFound" : undefined) {
    super(message, HttpCode.NOT_FOUND, undefined, messageKey);
  }
}
