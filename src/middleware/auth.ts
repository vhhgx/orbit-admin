import type { Middleware } from "koa";
import type { AuthService } from "../modules/auth/auth.service.js";

export function requireAuth(authService: AuthService): Middleware {
  return async (ctx, next) => {
    ctx.state.loginUser = await authService.resolveAuthorization(ctx.get("authorization"));
    await next();
  };
}
