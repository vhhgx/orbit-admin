import { createServer } from "node:http";
import { createHash, generateKeyPairSync, randomUUID } from "node:crypto";
import { once } from "node:events";
import jwt from "jsonwebtoken";

export async function providerFixture() {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const codes = new Map<string, { nonce: string; challenge: string }>();
  const subject = { value: "enterprise-member-77" };
  let issuer = "";
  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, issuer);
    res.setHeader("content-type", "application/json");
    if (url.pathname === "/.well-known/openid-configuration") {
      res.end(JSON.stringify({
        issuer, authorization_endpoint: issuer + "/authorize", token_endpoint: issuer + "/token",
        jwks_uri: issuer + "/jwks", response_types_supported: ["code"], subject_types_supported: ["public"],
        id_token_signing_alg_values_supported: ["RS256"], code_challenge_methods_supported: ["S256"]
      }));
    } else if (url.pathname === "/authorize") {
      const params = url.searchParams;
      const code = randomUUID();
      codes.set(code, { nonce: params.get("nonce")!, challenge: params.get("code_challenge")! });
      const redirect = new URL(params.get("redirect_uri")!);
      redirect.searchParams.set("state", params.get("state")!);
      redirect.searchParams.set("code", code);
      res.writeHead(302, { location: redirect.toString() }).end();
    } else if (url.pathname === "/jwks") {
      res.end(JSON.stringify({ keys: [{ ...publicKey.export({ format: "jwk" }), use: "sig", alg: "RS256", kid: "fixture" }] }));
    } else if (url.pathname === "/token") {
      let body = "";
      for await (const chunk of req) body += chunk.toString();
      const fields = new URLSearchParams(body);
      const code = fields.get("code")!;
      const message = codes.get(code);
      if (!message || !req.headers.authorization?.startsWith("Basic ") ||
        createHash("sha256").update(fields.get("code_verifier") || "").digest("base64url") !== message.challenge) {
        res.writeHead(400).end(JSON.stringify({ error: "invalid_grant" }));
        return;
      }
      codes.delete(code);
      const token = jwt.sign({ nonce: message.nonce }, privateKey, {
        keyid: "fixture", algorithm: "RS256", expiresIn: 120, subject: subject.value, audience: "local-client", issuer
      });
      res.end(JSON.stringify({ token_type: "Bearer", access_token: randomUUID(), expires_in: 120, id_token: token }));
    } else res.writeHead(404).end();
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("test IdP unavailable");
  issuer = "http://127.0.0.1:" + address.port;
  return {
    server, issuer, subject,
    options: { OIDC_ISSUER: issuer, OIDC_CLIENT_ID: "local-client", OIDC_CLIENT_SECRET: randomUUID(), OIDC_REDIRECT_URI: "http://127.0.0.1:8110/sso/callback" }
  };
}
