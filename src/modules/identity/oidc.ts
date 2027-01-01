import { createHash } from "node:crypto";
import * as oidc from "openid-client";
import { z } from "zod";
import type { AppDependencies } from "../../types.js";
import type { AuthService, ClientInfo } from "../auth/auth.service.js";
import { AppError, ForbiddenError } from "../../shared/errors.js";

const providers = new WeakMap<AppDependencies, { issuer: string; until: number; provider: oidc.Configuration }>();
const hash = (...parts: string[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
export const subjectKey = (issuer: string, sub: string) => hash(issuer, sub);

function safeEndpoint(url: URL, test: boolean) {
  return !url.username && !url.password && !url.hash &&
    (url.protocol === "https:" || (test && url.protocol === "http:" && url.hostname === "127.0.0.1"));
}

export function configured({ config, enterprise }: AppDependencies) {
  if (enterprise || !config.OIDC_CLIENT_ID || !config.OIDC_CLIENT_SECRET || !config.OIDC_ISSUER || !config.OIDC_REDIRECT_URI) return false;
  try {
    const issuer = new URL(config.OIDC_ISSUER);
    const callback = new URL(config.OIDC_REDIRECT_URI);
    return !issuer.search && !callback.search && callback.pathname === "/sso/callback" &&
      safeEndpoint(issuer, config.NODE_ENV === "test") && safeEndpoint(callback, config.NODE_ENV === "test");
  } catch { return false; }
}

async function provider(deps: AppDependencies) {
  if (!configured(deps)) throw new ForbiddenError("当前环境未启用企业登录");
  const { OIDC_ISSUER: issuer, OIDC_CLIENT_ID: client, OIDC_CLIENT_SECRET: secret, NODE_ENV } = deps.config;
  const prior = providers.get(deps);
  if (prior && prior.until > Date.now() && prior.issuer === issuer) return prior.provider;
  const testing = NODE_ENV === "test" && issuer.startsWith("http://127.0.0.1:");
  try {
    const config = await oidc.discovery(new URL(issuer), client, { client_secret: secret, id_token_signed_response_alg: "RS256" },
      oidc.ClientSecretBasic(secret), {
        timeout: 8, execute: testing ? [oidc.allowInsecureRequests, oidc.enableNonRepudiationChecks] : [oidc.enableNonRepudiationChecks]
      });
    const meta = config.serverMetadata();
    if (meta.issuer !== issuer || [meta.authorization_endpoint, meta.token_endpoint, meta.jwks_uri].some(endpoint =>
      !endpoint || !safeEndpoint(new URL(endpoint), testing))) throw new Error("不支持的端点");
    config.timeout = 8;
    providers.set(deps, { issuer, provider: config, until: Date.now() + 15 * 60000 });
    return config;
  } catch { throw new AppError("无法读取企业身份源，请检查地址与服务器配置"); }
}

export async function startLogin(deps: AppDependencies) {
  const idp = await provider(deps);
  const state = oidc.randomState();
  const proof = oidc.randomState();
  const nonce = oidc.randomNonce();
  const verifier = oidc.randomPKCECodeVerifier();
  const url = oidc.buildAuthorizationUrl(idp, {
    scope: "openid", response_type: "code", redirect_uri: deps.config.OIDC_REDIRECT_URI,
    state, nonce, code_challenge_method: "S256", code_challenge: await oidc.calculatePKCECodeChallenge(verifier)
  });
  await deps.db("rh_login_state").where("expires_at", "<=", Date.now()).del();
  await deps.db("rh_login_state").insert({ state_id: hash(state, proof), verifier, nonce, expires_at: Date.now() + 300000 });
  return { url: url.toString(), proof, state };
}

export async function completeLogin(deps: AppDependencies, auth: AuthService, client: ClientInfo, input: unknown) {
  const { code, state, proof, iss } = z.strictObject({
    code: z.string().min(1).max(4096), state: z.string().min(16).max(128), proof: z.string().min(16).max(128),
    iss: z.string().max(512).optional()
  }).parse(input);
  const idp = await provider(deps);
  const stateId = hash(state, proof);
  const pending = await deps.db("rh_login_state").where("state_id", stateId).first();
  if (!pending || !await deps.db("rh_login_state").where("state_id", stateId).where("expires_at", ">", Date.now()).del()) {
    throw new ForbiddenError("登录请求已过期或已使用，请重新发起");
  }
  const url = new URL(deps.config.OIDC_REDIRECT_URI);
  url.searchParams.set("code", code);
  url.searchParams.set("state", state);
  if (iss) url.searchParams.set("iss", iss);
  let binding: string;
  try {
    const tokens = await oidc.authorizationCodeGrant(idp, url, {
      expectedNonce: pending.nonce, expectedState: state, pkceCodeVerifier: pending.verifier, idTokenExpected: true
    });
    const claims = tokens.claims();
    if (!claims?.sub || claims.iss !== deps.config.OIDC_ISSUER || claims.sub.length > 255) throw new Error("无效身份");
    binding = subjectKey(claims.iss, claims.sub);
  } catch { throw new ForbiddenError("企业身份验证失败，请重新登录"); }
  return auth.enterpriseLogin(deps.config.OIDC_ISSUER, binding, client);
}
