import { readdir, readFile } from "node:fs/promises";
import { basename, extname, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ignoredDirectories = new Set([".git", "dist", "node_modules", "uploads"]);
const forbiddenExtensions = new Set([".class", ".jar", ".java", ".war"]);
const forbiddenBuildFiles = new Set(["build.gradle", "gradlew", "mvnw", "pom.xml", "settings.gradle"]);

describe("Node-only repository boundary", () => {
  it("contains no Java source, bytecode, archives, or build files", async () => {
    const files = await walk(process.cwd());
    const forbidden = files.filter((file) => forbiddenExtensions.has(extname(file).toLowerCase()) || forbiddenBuildFiles.has(basename(file)));
    expect(forbidden.map((file) => relative(process.cwd(), file))).toEqual([]);
  });

  it("contains no Java package syntax, Spring/MyBatis annotations, or Java templates", async () => {
    const roots = ["src", "scripts", "generator-templates"].map((path) => resolve(path));
    const files = (await Promise.all(roots.map(walk))).flat();
    const textFiles = files.filter((file) => [".js", ".mjs", ".ts", ".vm"].includes(extname(file)));
    const matches: string[] = [];
    const javaSyntax = /^\s*(?:package\s+[a-z][\w.]+;|import\s+(?:java|javax|org\.springframework|org\.apache\.ibatis)\.|@(?:Autowired|Mapper|RestController|Service)\b)/mu;
    for (const file of textFiles) {
      if (javaSyntax.test(await readFile(file, "utf8"))) matches.push(relative(process.cwd(), file));
    }
    expect(matches).toEqual([]);
    expect(files.some((file) => /generator-templates[\\/]vm[\\/](?:java|xml)[\\/]/u.test(file))).toBe(false);
  });
});

async function walk(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    if (entry.isDirectory() && ignoredDirectories.has(entry.name)) continue;
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) files.push(...await walk(path));
    else if (entry.isFile()) files.push(path);
  }
  return files;
}
