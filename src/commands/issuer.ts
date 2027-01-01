import { generateKeyPairSync, createPrivateKey, sign } from "node:crypto";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { entitlementSchema, receiptSchema } from "../modules/delivery/entitlements.js";
import { checksum } from "../modules/delivery/files.js";

const [action, input, source, target, ...releases] = process.argv.slice(2);
const usage = [
  "issuer init <new-secure-dir>",
  "issuer license <private.pem> <terms.json> <out.json> <component.mjs> [other-component.mjs ...]",
  "issuer receipt <private.pem> <receipt.json> <out.json>"
].join("\n");

async function run() {
  if (action === "init" && input) {
    const folder = resolve(input);
    await mkdir(folder, { mode: 0o700 });
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    await writeFile(join(folder, "private.pem"), privateKey.export({ type: "pkcs8", format: "pem" }), { flag: "wx", mode: 0o600 });
    await writeFile(join(folder, "public.pem"), publicKey.export({ type: "spki", format: "pem" }), { flag: "wx", mode: 0o644 });
    return "已生成签发方密钥。请只将 public.pem 交给使用方。";
  }
  if (["license", "receipt"].includes(action ?? "") && input && source && target) {
    const privateKey = createPrivateKey(await readFile(input));
    if (privateKey.asymmetricKeyType !== "ed25519") throw new Error("密钥类型错误");
    const doc = JSON.parse(await readFile(source, "utf8"));
    const value = action === "receipt" ? receiptSchema.parse({ ...doc, format: "orbit-admin-receipt/1" }) : entitlementSchema.parse({
      ...doc, format: "orbit-admin-support/1", component: "support-analysis",
      supportedReleases: [...new Set(await Promise.all(releases.map(path => checksum(path))))]
    });
    const bytes = Buffer.from(JSON.stringify(value), "utf8");
    const result = { payload: bytes.toString("base64url"), signature: sign(null, bytes, privateKey).toString("base64url") };
    await writeFile(target, JSON.stringify(result) + "\n", { flag: "wx", mode: 0o600 });
    return "已签发 " + target;
  }
  throw new Error(usage);
}

try { console.log(await run()); }
catch (e) { console.error(e instanceof Error ? e.message : usage); process.exitCode = 1; }
