import { existsSync } from "node:fs";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const json = async path => JSON.parse(await readFile(path, "utf8"));

const supplements = new Map([
  ["saxes@5.0.1", { file: "saxes.LICENSE", source: "https://github.com/lddubeau/saxes/blob/v5.0.1/LICENSE" }],
  ["@vue/devtools-api@6.6.4", { file: "vue-devtools.LICENSE", source: "https://github.com/vuejs/devtools-v6/blob/df6ab6bb7791a7a525a97990de73b3ea5e9a1941/LICENSE" }],
  ["koa-compose@4.1.0", { file: "koa-compose.LICENSE", source: "https://github.com/koajs/compose/blob/master/LICENSE", review: true }]
]);

async function supplementalNotice(dir, src, pkg, id) {
  const saved = supplements.get(id);
  if (saved) return { ...saved, text: await readFile(join(import.meta.dirname, "notices", saved.file), "utf8") };
  const isAws = pkg.name.startsWith("@aws-sdk/") && pkg.license === "Apache-2.0" &&
    pkg.repository?.url?.includes("aws/aws-sdk-js-v3");
  const isCanvas = pkg.name.startsWith("@napi-rs/canvas-linux-") && pkg.license === "MIT" &&
    pkg.repository?.url?.includes("Brooooooklyn/canvas");
  if (isAws || isCanvas) {
    const source = isAws ? "@aws-sdk/client-s3" : "@napi-rs/canvas";
    const file = join(dir, "node_modules", source, "LICENSE");
    return { source: source + "/LICENSE (same project)", text: await readFile(file, "utf8") };
  }
  const readme = (await readdir(src)).find(name => /^readme(?:\.md)?$/i.test(name));
  if (readme) {
    const text = await readFile(join(src, readme), "utf8");
    const offset = text.search(/^Copyright \(c\)/im);
    if (offset >= 0 && /permission is hereby granted/i.test(text.slice(offset))) {
      return { source: readme, text: text.slice(offset).replaceAll("&lt;", "<").replaceAll("&gt;", ">") };
    }
  }
}

export async function notices(project, folder, offline) {
  const dependencies = [];
  const texts = new Map();
  const manual = [];
  for (const scope of ["server", "client"]) {
    const dir = scope === "server" ? (offline ? folder : project) : join(project, "web");
    const packages = (await json(join(dir, "package-lock.json"))).packages;
    for (const [name, item] of Object.entries(packages)) {
      if (!name || item.dev) continue;
      if (!name.startsWith("node_modules/") || name.includes("..") || item.link) throw new Error("依赖路径异常 " + name);
      const src = resolve(dir, name);
      if (!existsSync(join(src, "package.json")) && item.optional) continue;
      const pkg = await json(join(src, "package.json"));
      if (pkg.version !== item.version) throw new Error("依赖与锁文件版本不一致 " + name);
      const id = pkg.name + "@" + pkg.version;
      const license = item.license || pkg.license || "UNKNOWN";
      const files = (await readdir(src, { withFileTypes: true })).filter(f => f.isFile() &&
        /^(?:license|licence|notice|copying|copyright)(?:[. _-].*)?$/i.test(f.name));
      const labels = files.map(f => f.name).sort();
      const extra = !labels.length ? await supplementalNotice(dir, src, pkg, id) : undefined;
      if (extra) labels.push(extra.source);
      dependencies.push({ scope, name: pkg.name, version: pkg.version, license, notices: labels, integrity: item.integrity });
      if (!labels.length || extra?.review || license === "UNKNOWN" || /^(?:AGPL|GPL|LGPL|UNLICENSED|SEE LICENSE)/.test(license)) manual.push({ scope, id, license });
      if (!texts.has(id)) {
        const notices = extra ? ["## " + extra.source + "\n\n" + extra.text] : [];
        for (const file of extra ? [] : labels) notices.push("## " + file + "\n\n" + await readFile(join(src, file), "utf8"));
        texts.set(id, "# " + id + " · " + license + "\n\n" + notices.join("\n"));
      }
    }
  }
  await writeFile(join(folder, "DEPENDENCIES.json"), JSON.stringify({ dependencies, manual }, null, 2) + "\n");
  await writeFile(join(folder, "THIRD-PARTY-NOTICES.txt"), [...texts.values()].join("\n\n----------\n\n"));
  return { entries: dependencies.length, review: manual.length };
}
