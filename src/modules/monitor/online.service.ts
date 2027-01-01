import type { AppDependencies, LoginUser } from "../../types.js";
import type { PageQuery } from "../../shared/pagination.js";

export class OnlineService {
  constructor(private readonly deps: AppDependencies) {}
  async list(filters: PageQuery & { ipaddr?: string | undefined; userName?: string | undefined }): Promise<{ rows: unknown[]; total: number }> {
    const keys = await this.deps.cache.keys("login_tokens:*");
    const sessions: LoginUser[] = [];
    for (const key of keys) {
      const value = await this.deps.cache.get(key);
      if (!value) continue;
      const session = JSON.parse(value) as LoginUser;
      if (filters.ipaddr && session.ipaddr !== filters.ipaddr) continue;
      if (filters.userName && session.user.user_name !== filters.userName) continue;
      sessions.push(session);
    }
    sessions.reverse();
    const rows = sessions.map((session) => ({
      tokenId: session.token, userName: session.user.user_name, deptName: session.user.dept_name ?? "", ipaddr: session.ipaddr,
      loginLocation: session.loginLocation, browser: session.browser, os: session.os, loginTime: new Date(session.loginTime)
    }));
    return { rows, total: sessions.length };
  }
  async forceLogout(tokenId: string): Promise<void> { await this.deps.cache.delete(`login_tokens:${tokenId}`); }
}
