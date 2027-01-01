export const HttpCode = {
  SUCCESS: 200,
  CREATED: 201,
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  TOO_MANY_REQUESTS: 429,
  ERROR: 500
} as const;

export const CacheKeys = {
  captcha: (uuid: string) => `captcha_codes:${uuid}`,
  loginToken: (tokenId: string) => `login_tokens:${tokenId}`,
  passwordError: (username: string) => `pwd_err_cnt:${username}`,
  config: (key: string) => `sys_config:${key}`,
  dict: (type: string) => `sys_dict:${type}`
} as const;

export const UserConstants = {
  NORMAL: "0",
  DISABLED: "1",
  NOT_DELETED: "0",
  DELETED: "2",
  ADMIN_ID: 1,
  ADMIN_ROLE_ID: 1,
  MENU_ROOT_ID: 0
} as const;
