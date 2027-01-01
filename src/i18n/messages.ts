export const messages = {
  "zh-CN": {
    "errors.validation": "参数校验失败",
    "errors.unauthorized": "认证失败，无法访问系统资源",
    "errors.forbidden": "没有权限，请联系管理员授权",
    "errors.notFound": "资源不存在",
    "errors.internal": "系统异常，请联系管理员",
    "errors.routeNotFound": "请求地址不存在: {method} {path}",
    "auth.userNotLoggedIn": "用户未登录",
    "auth.loginExpired": "登录状态已过期",
    "auth.tokenInvalid": "令牌验证失败"
  },
  en: {
    "errors.validation": "Request validation failed",
    "errors.unauthorized": "Authentication is required to access this resource",
    "errors.forbidden": "You do not have permission to access this resource",
    "errors.notFound": "Resource not found",
    "errors.internal": "An internal server error occurred",
    "errors.routeNotFound": "Request path not found: {method} {path}",
    "auth.userNotLoggedIn": "You are not logged in",
    "auth.loginExpired": "Your login session has expired",
    "auth.tokenInvalid": "Token validation failed"
  }
} as const;

export type Locale = keyof typeof messages;
export type MessageKey = keyof (typeof messages)["zh-CN"];
