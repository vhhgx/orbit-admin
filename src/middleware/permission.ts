import type { Middleware } from "koa";
import { ForbiddenError, UnauthorizedError } from "../shared/errors.js";

export function hasPermission(permission: string): Middleware {
  return async (ctx, next) => {
    const loginUser = ctx.state.loginUser;
    if (!loginUser) throw new UnauthorizedError();
    if (!matchesAny(loginUser.permissions, permission)) throw new ForbiddenError();
    await next();
  };
}

export function hasAnyPermission(...permissions: string[]): Middleware {
  return async (ctx, next) => {
    const loginUser = ctx.state.loginUser;
    if (!loginUser) throw new UnauthorizedError();
    if (!permissions.some((permission) => matchesAny(loginUser.permissions, permission))) {
      throw new ForbiddenError();
    }
    await next();
  };
}

export function hasRole(role: string): Middleware {
  return async (ctx, next) => {
    const loginUser = ctx.state.loginUser;
    if (!loginUser) throw new UnauthorizedError();
    if (!loginUser.roles.includes("admin") && !loginUser.roles.includes(role)) throw new ForbiddenError();
    await next();
  };
}

export function hasAnyRole(...roles: string[]): Middleware {
  return async (ctx, next) => {
    const loginUser = ctx.state.loginUser;
    if (!loginUser) throw new UnauthorizedError();
    if (!loginUser.roles.includes("admin") && !roles.some((role) => loginUser.roles.includes(role))) {
      throw new ForbiddenError();
    }
    await next();
  };
}

export function matchesAny(granted: string[], required: string): boolean {
  if (granted.includes("*:*:*")) return true;
  const requiredParts = required.split(":");
  return granted.some((candidate) => {
    const parts = candidate.split(":");
    return requiredParts.every((part, index) => parts[index] === "*" || parts[index] === part);
  });
}
