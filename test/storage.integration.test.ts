import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Response } from "superagent";
import type { File as FormidableFile } from "formidable";
import type { AppDependencies } from "../src/types.js";
import { createApp } from "../src/app.js";
import { backupFiles, restoreBucket } from "../src/modules/delivery/portable-db.js";
import { S3FileStorage } from "../src/modules/common/s3-file-storage.js";
import { FileService } from "../src/modules/common/file.service.js";
import { closeTestDependencies, createTestDependencies } from "./helpers.js";

const real = process.env.RUN_STORAGE_INFRA === "true" ? describe : describe.skip;

real("S3-compatible file storage", () => {
  let deps: AppDependencies;
  let http: ReturnType<typeof request>;
  let files: FileService;
  let token: string;
  let temporaryDirectory: string;
  const auth = () => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    temporaryDirectory = await mkdtemp(join(tmpdir(), "ruoyi-s3-test-"));
    deps = await createTestDependencies({
      CAPTCHA_ENABLED: "false",
      FILE_STORAGE_DRIVER: "s3",
      S3_ENDPOINT: process.env.S3_ENDPOINT ?? "http://127.0.0.1:9000",
      S3_REGION: "us-east-1",
      S3_BUCKET: process.env.S3_BUCKET ?? "ruoyi-integration",
      S3_PREFIX: "tests",
      S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID ?? "ruoyi-test",
      S3_SECRET_ACCESS_KEY: process.env.S3_SECRET_ACCESS_KEY ?? "ruoyi-test-secret",
      S3_FORCE_PATH_STYLE: "true",
      S3_AUTO_CREATE_BUCKET: "true",
      PROFILE_PATH: temporaryDirectory
    });
    files = new FileService(deps.config);
    http = request(createApp(deps).callback());
    token = (await http.post("/login").send({ username: "admin", password: "admin123" })).body.token;
  }, 30_000);

  afterAll(async () => {
    if (deps) await closeTestDependencies(deps);
    if (temporaryDirectory) await rm(temporaryDirectory, { recursive: true, force: true });
  });

  it("uploads and streams objects through the existing profile API", async () => {
    const uploaded = await http.post("/common/upload").set(auth()).attach("file", Buffer.from("minio-content"), "minio.txt");
    expect(uploaded.body).toMatchObject({ code: 200, originalFilename: "minio.txt" });
    expect(uploaded.body.fileName).toMatch(/^\/profile\/upload\//);
    expect((await http.get(uploaded.body.fileName)).text).toBe("minio-content");
    expect(await files.exists(uploaded.body.fileName)).toBe(true);

    await files.removeResource(uploaded.body.fileName);
    expect(await files.exists(uploaded.body.fileName)).toBe(false);
  });

  it("copies all objects to an isolated prefix and refuses to overwrite existing objects", async () => {
    const uploaded = await http.post("/business/customer/1/files").set(auth()).attach("file", Buffer.from("private-object"), "proof.txt");
    expect(uploaded.body.code).toBe(200);
    const key = (await deps.db("rh_attachment").where("id", uploaded.body.data.id).first()).storage_key;
    await backupFiles(deps.config, join(temporaryDirectory, "files"));
    const config = { ...deps.config, S3_PREFIX: "restore-" + Date.now() };
    const storage = new S3FileStorage(config);
    try {
      await restoreBucket(config, temporaryDirectory);
      const chunks: Buffer[] = [];
      for await (const part of await storage.open(key)) chunks.push(Buffer.from(part));
      expect(Buffer.concat(chunks).toString()).toEqual("private-object");
      await expect(restoreBucket(config, temporaryDirectory)).rejects.toThrow("空前缀");
    } finally {
      for (const item of await storage.listObjects()) await storage.delete(item.key);
      storage.close();
    }
  });

  it("supports direct put, stat, open and delete operations", async () => {
    const source = join(temporaryDirectory, "source.txt");
    await writeFile(source, "streamed-object");
    const stored = await files.store({
      filepath: source,
      originalFilename: "direct.txt",
      newFilename: "source.txt",
      mimetype: "text/plain",
      size: 15,
      mtime: new Date(),
      hashAlgorithm: false,
      toJSON: () => ({})
    } as unknown as FormidableFile);
    expect(stored.absolutePath).toMatch(/^s3:\/\//);
    const resolved = await files.resolveExisting(stored.relativePath);
    expect(resolved.size).toBe(15);
    const chunks: Buffer[] = [];
    for await (const chunk of resolved.stream) chunks.push(Buffer.from(chunk));
    expect(Buffer.concat(chunks).toString()).toBe("streamed-object");
    const partial = await files.resolveExisting(stored.relativePath, { start: 0, end: 6 });
    const partialChunks: Buffer[] = [];
    for await (const chunk of partial.stream) partialChunks.push(Buffer.from(chunk));
    expect(Buffer.concat(partialChunks).toString()).toBe("streame");
    await files.removeResource(stored.relativePath);
    expect(await files.exists(stored.relativePath)).toBe(false);
  });

  it("uploads, merges, and ranges a resumable object in S3", async () => {
    const source = Buffer.alloc(5 * 1024 * 1024 + 11, 23);
    const initialized = await http.post("/common/upload/chunk/init").set(auth()).send({
      originalFilename: "resumable-s3.txt", fileSize: source.length, contentType: "text/plain", chunkSize: 5 * 1024 * 1024
    });
    const uploadId = initialized.body.uploadId as string;
    const first = source.subarray(0, 5 * 1024 * 1024);
    const second = source.subarray(5 * 1024 * 1024);
    await http.put(`/common/upload/chunk/${uploadId}/1`).set(auth()).set("Content-Type", "application/octet-stream").send(second).expect(200);
    await http.put(`/common/upload/chunk/${uploadId}/0`).set(auth()).set("Content-Type", "application/octet-stream").send(first).expect(200);
    const completed = await http.post(`/common/upload/chunk/${uploadId}/complete`).set(auth()).send({});
    expect(completed.body.completed).toBe(true);
    const range = await http.get(completed.body.fileName).set("Range", "bytes=5242875-5242890").buffer(true).parse(binaryParser);
    expect(range.status).toBe(206);
    expect(range.body).toEqual(source.subarray(5242875, 5242891));
    await files.removeResource(completed.body.fileName);
  });

  it("compensates a newly stored avatar when the database update fails", async () => {
    const first = await http.post("/system/user/profile/avatar").set(auth()).attach("avatarfile", Buffer.from("first"), "first.jpg");
    const oldAvatar = first.body.imgUrl as string;
    await deps.db.raw("CREATE TRIGGER block_s3_avatar_update BEFORE UPDATE OF avatar ON sys_user WHEN OLD.user_id = 1 BEGIN SELECT RAISE(ABORT, 's3 avatar update blocked'); END");
    try {
      const failed = await http.post("/system/user/profile/avatar").set(auth()).attach("avatarfile", Buffer.from("second"), "second.jpg");
      expect(failed.body.msg).toContain("s3 avatar update blocked");
      expect(await files.exists(oldAvatar)).toBe(true);
      expect((await deps.db("sys_user").where({ user_id: 1 }).first()).avatar).toBe(oldAvatar);
    } finally {
      await deps.db.raw("DROP TRIGGER IF EXISTS block_s3_avatar_update");
      await files.removeResource(oldAvatar);
    }
  });
});

function binaryParser(response: Response, callback: (error: Error | null, body?: Buffer) => void): void {
  const chunks: Buffer[] = [];
  response.on("data", (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
  response.on("end", () => callback(null, Buffer.concat(chunks)));
  response.on("error", (error: Error) => callback(error));
}
