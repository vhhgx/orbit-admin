import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AppDependencies } from "../src/types.js";
import { createApp } from "../src/app.js";
import { closeTestDependencies, createTestDependencies } from "./helpers.js";

describe("resumable chunk uploads and range resources", () => {
  let deps: AppDependencies;
  let http: ReturnType<typeof request>;
  let token: string;
  let profilePath: string;
  const auth = () => ({ Authorization: `Bearer ${token}` });

  beforeEach(async () => {
    profilePath = await mkdtemp(join(tmpdir(), "ruoyi-chunk-upload-"));
    deps = await createTestDependencies({
      CAPTCHA_ENABLED: "false",
      PROFILE_PATH: profilePath,
      FILE_UPLOAD_CHUNK_SIZE_MB: "1",
      FILE_UPLOAD_MAX_SIZE_MB: "10"
    });
    http = request(createApp(deps).callback());
    token = (await http.post("/login").send({ username: "admin", password: "admin123" })).body.token;
  });

  afterEach(async () => {
    await closeTestDependencies(deps);
    await rm(profilePath, { recursive: true, force: true });
  });

  it("resumes out-of-order chunks, merges idempotently, and serves byte ranges", async () => {
    const source = Buffer.alloc(2 * 1024 * 1024 + 123);
    for (let index = 0; index < source.length; index += 1) source[index] = index % 251;
    const initialized = await http.post("/common/upload/chunk/init").set(auth()).send({
      originalFilename: "resume.mp4",
      fileSize: source.length,
      fileHash: "sha256:resume-test",
      contentType: "video/mp4",
      chunkSize: 1024 * 1024
    });
    expect(initialized.body).toMatchObject({ code: 200, totalChunks: 3, uploadedChunks: [], completed: false });
    const uploadId = initialized.body.uploadId as string;

    const uploadChunk = (index: number) => http.put(`/common/upload/chunk/${uploadId}/${index}`)
      .set(auth()).set("Content-Type", "application/octet-stream")
      .send(source.subarray(index * 1024 * 1024, Math.min(source.length, (index + 1) * 1024 * 1024)));
    await uploadChunk(1).expect(200);
    expect((await http.get(`/common/upload/chunk/${uploadId}`).set(auth())).body.uploadedChunks).toEqual([1]);
    await uploadChunk(1).expect(200);
    await uploadChunk(0).expect(200);
    await uploadChunk(2).expect(200);

    const completed = await http.post(`/common/upload/chunk/${uploadId}/complete`).set(auth()).send({});
    expect(completed.body).toMatchObject({ code: 200, completed: true, uploadedChunks: [0, 1, 2] });
    expect(completed.body.fileName).toMatch(/^\/profile\/upload\//);
    expect(await readFile(join(profilePath, ".chunks", uploadId, "0.part")).catch(() => null)).toBeNull();
    const resource = completed.body.fileName as string;
    const range = await http.get(resource).set("Range", "bytes=1048570-1048699");
    expect(range.status).toBe(206);
    expect(range.headers["accept-ranges"]).toBe("bytes");
    expect(range.headers["content-range"]).toBe(`bytes 1048570-1048699/${source.length}`);
    expect(range.body).toEqual(source.subarray(1048570, 1048700));

    const commonRange = await http.get("/common/download/resource").set(auth()).set("Range", "bytes=0-31").query({ resource });
    expect(commonRange.status).toBe(206);
    expect(commonRange.body).toEqual(source.subarray(0, 32));
    expect((await http.get(resource).set("Range", `bytes=${source.length}-`)).status).toBe(416);

    const instant = await http.post("/common/upload/chunk/init").set(auth()).send({
      originalFilename: "resume.mp4", fileSize: source.length, fileHash: "sha256:resume-test", contentType: "video/mp4", chunkSize: 1024 * 1024
    });
    expect(instant.body).toMatchObject({ code: 200, completed: true, uploadedChunks: [0, 1, 2], fileName: resource });
  });

  it("accepts HLS playlists and serves the correct MIME type", async () => {
    const folder = "upload/hls/test-package";
    const playlist = "#EXTM3U\n#EXT-X-VERSION:3\n#EXTINF:1.0,\nsegment-000.ts\n#EXT-X-ENDLIST\n";
    const uploadAsset = async (filename: string, content: Buffer | string, contentType: string) => {
      const initialized = await http.post("/common/upload/chunk/init").set(auth()).send({
        originalFilename: filename, fileSize: Buffer.byteLength(content), contentType, chunkSize: 1024 * 1024,
        storageFolder: folder, preserveFilename: true
      });
      const uploadId = initialized.body.uploadId as string;
      await http.put(`/common/upload/chunk/${uploadId}/0`).set(auth()).set("Content-Type", contentType).send(content);
      return (await http.post(`/common/upload/chunk/${uploadId}/complete`).set(auth()).send({})).body;
    };
    const completed = await uploadAsset("playlist.m3u8", playlist, "application/vnd.apple.mpegurl");
    const segmentCompleted = await uploadAsset("segment-000.ts", Buffer.from("mpeg-ts-segment"), "video/mp2t");
    expect(completed.fileName).toBe("/profile/upload/hls/test-package/playlist.m3u8");
    expect(segmentCompleted.fileName).toBe("/profile/upload/hls/test-package/segment-000.ts");
    const resource = await http.get(completed.fileName);
    expect(resource.status).toBe(200);
    expect(resource.headers["content-type"]).toContain("application/vnd.apple.mpegurl");
    expect(resource.text).toBe(playlist);
    const segment = await http.get("/profile/upload/hls/test-package/segment-000.ts");
    expect(segment.status).toBe(200);
    expect(segment.body.toString()).toBe("mpeg-ts-segment");
  });

  it("cancels a session and removes its temporary chunks", async () => {
    const initialized = await http.post("/common/upload/chunk/init").set(auth()).send({
      originalFilename: "cancel.txt", fileSize: 1024 * 1024, chunkSize: 1024 * 1024
    });
    const uploadId = initialized.body.uploadId as string;
    await http.put(`/common/upload/chunk/${uploadId}/0`).set(auth()).send(Buffer.alloc(1024 * 1024, 7));
    await http.delete(`/common/upload/chunk/${uploadId}`).set(auth()).expect(200);
    expect((await http.get(`/common/upload/chunk/${uploadId}`).set(auth())).body).toEqual({ code: 404, msg: "上传会话不存在" });
    expect(await readFile(join(profilePath, ".chunks", uploadId, "0.part")).catch(() => null)).toBeNull();
  });

  it("rejects unsafe HLS folders, invalid chunk lengths, and cross-user access", async () => {
    const unsafe = await http.post("/common/upload/chunk/init").set(auth()).send({
      originalFilename: "unsafe.m3u8", fileSize: 1024 * 1024, chunkSize: 1024 * 1024, storageFolder: "upload/../private"
    });
    expect(unsafe.body).toMatchObject({ code: 500, msg: "存储目录不正确" });

    const initialized = await http.post("/common/upload/chunk/init").set(auth()).send({
      originalFilename: "owned.txt", fileSize: 1024 * 1024, chunkSize: 1024 * 1024
    });
    const uploadId = initialized.body.uploadId as string;
    const otherToken = (await http.post("/login").send({ username: "ry", password: "admin123" })).body.token as string;
    expect((await http.get(`/common/upload/chunk/${uploadId}`).set({ Authorization: `Bearer ${otherToken}` })).body).toMatchObject({ code: 404 });
    const wrongLength = await http.put(`/common/upload/chunk/${uploadId}/0`).set(auth()).send(Buffer.alloc(10));
    expect(wrongLength.body).toMatchObject({ code: 500, msg: "分片大小不正确" });
    expect((await http.get(`/common/upload/chunk/${uploadId}`).set(auth())).body.uploadedChunks).toEqual([]);
  });
});
