import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AppDependencies } from "../src/types.js";
import { createApp } from "../src/app.js";
import { createTestDependencies, closeTestDependencies } from "./helpers.js";

describe("common files and personal profile", () => {
  let deps: AppDependencies;
  let http: ReturnType<typeof request>;
  let token: string;
  let profilePath: string;
  const auth = () => ({ Authorization: `Bearer ${token}` });

  beforeEach(async () => {
    profilePath = await mkdtemp(join(tmpdir(), "ruoyi-profile-"));
    deps = await createTestDependencies({ CAPTCHA_ENABLED: "false", PROFILE_PATH: profilePath });
    http = request(createApp(deps).callback());
    token = (await http.post("/login").send({ username: "admin", password: "admin123" })).body.token;
  });
  afterEach(async () => {
    await closeTestDependencies(deps);
    await rm(profilePath, { recursive: true, force: true });
  });

  it("uploads files, serves profile resources, and rejects path traversal", async () => {
    expect((await http.post("/common/upload").attach("file", Buffer.from("anonymous"), "anonymous.txt")).body).toEqual({ code: 401, msg: "用户未登录" });
    expect((await http.post("/common/upload").set(auth())).body).toEqual({ code: 500, msg: "上传文件不能为空" });
    expect((await http.post("/common/uploads").set(auth())).body).toEqual({ code: 500, msg: "上传文件不能为空" });
    const upload = await http.post("/common/upload").set(auth()).attach("file", Buffer.from("image-content"), "photo.png");
    expect(upload.body).toMatchObject({ code: 200, originalFilename: "photo.png" });
    expect(upload.body.fileName).toMatch(/^\/profile\/upload\/\d{4}\/\d{2}\/\d{2}\/photo_\d{12}A\d{3}\.png$/);
    const resource = await http.get(upload.body.fileName).expect(200);
    expect(resource.body.toString()).toBe("image-content");

    const multiple = await http.post("/common/uploads").set(auth())
      .attach("files", Buffer.from("one"), "one.txt")
      .attach("files", Buffer.from("two"), "two.txt");
    expect(multiple.body.code).toBe(200);
    expect(multiple.body.originalFilenames.split(",")).toEqual(["one.txt", "two.txt"]);

    const traversal = await http.get("/common/download/resource").set(auth()).query({ resource: "../../etc/passwd" });
    expect(traversal.status).toBe(200);
    expect(traversal.body).toEqual(Buffer.alloc(0));
  });

  it("matches official filename, extension, MIME, and multipart size boundaries", async () => {
    const unicode = await http.post("/common/upload").set(auth()).attach("file", Buffer.from("unicode"), "客户 资料(最终).TXT");
    expect(unicode.body).toMatchObject({ code: 200, originalFilename: "客户 资料(最终).TXT" });
    expect(unicode.body.newFileName).toMatch(/^客户 资料\(最终\)_\d{12}A\d{3}\.TXT$/);
    expect((await http.get(unicode.body.fileName)).text).toBe("unicode");

    const inferred = await http.post("/common/upload").set(auth()).attach("file", Buffer.from("png"), { filename: "no-extension", contentType: "image/png" });
    expect(inferred.body.newFileName).toMatch(/^no-extension_\d{12}A\d{3}\.png$/);

    const doubleExtension = await http.post("/common/upload").set(auth()).attach("file", Buffer.from("bad"), "report.txt.EXE");
    expect(doubleExtension.body).toEqual({
      code: 500,
      msg: "文件[report.txt.EXE]后缀[EXE]不正确，请上传[bmp, gif, jpg, jpeg, png, doc, docx, xls, xlsx, ppt, pptx, txt, rar, zip, gz, bz2, mp4, avi, rmvb, pdf]格式"
    });

    const longName = `${"a".repeat(97)}.txt`;
    expect(longName).toHaveLength(101);
    expect((await http.post("/common/upload").set(auth()).attach("file", Buffer.from("long"), longName)).body).toEqual({
      code: 500,
      msg: "上传的文件名最长100个字符"
    });

    const empty = await http.post("/common/upload").set(auth()).attach("file", Buffer.alloc(0), "empty.txt");
    expect(empty.body.code).toBe(200);
    expect((await http.get(empty.body.fileName)).text).toBe("");

    const oversized = await http.post("/common/upload").set(auth()).attach("file", Buffer.alloc(10 * 1024 * 1024 + 1), "oversized.txt");
    expect(oversized.body).toEqual({ code: 500, msg: "Maximum upload size exceeded" });

    const oversizedTotal = await http.post("/common/uploads").set(auth())
      .attach("files", Buffer.alloc(7 * 1024 * 1024), "total-one.txt")
      .attach("files", Buffer.alloc(7 * 1024 * 1024), "total-two.txt")
      .attach("files", Buffer.alloc(7 * 1024 * 1024), "total-three.txt");
    expect(oversizedTotal.body).toEqual({ code: 500, msg: "Maximum upload size exceeded" });
  });

  it("keeps official partial multi-upload behavior and download headers", async () => {
    const partial = await http.post("/common/uploads").set(auth())
      .attach("files", Buffer.from("kept"), "first.txt")
      .attach("files", Buffer.from("rejected"), "second.exe");
    expect(partial.body.code).toBe(500);
    const uploadedFiles = await recursiveFiles(profilePath);
    expect(uploadedFiles.some((file) => /\/upload\/\d{4}\/\d{2}\/\d{2}\/first_\d{12}A\d{3}\.txt$/.test(file))).toBe(true);

    const downloadDirectory = join(profilePath, "download");
    await mkdir(downloadDirectory, { recursive: true });
    await writeFile(join(downloadDirectory, "probe_客户 资料.txt"), "download-content");
    const downloaded = await http.get("/common/download").set(auth()).query({ fileName: "probe_客户 资料.txt", delete: "true" });
    expect(downloaded.body.toString()).toBe("download-content");
    expect(downloaded.headers["content-type"]).toContain("application/octet-stream");
    expect(downloaded.headers["access-control-expose-headers"]).toBe("Content-Disposition,download-filename");
    expect(downloaded.headers["content-disposition"]).toMatch(/^attachment; filename=\d+%E5%AE%A2%E6%88%B7%20%E8%B5%84%E6%96%99\.txt;filename\*=utf-8''/);
    expect(downloaded.headers["download-filename"]).toMatch(/^\d+%E5%AE%A2%E6%88%B7%20%E8%B5%84%E6%96%99\.txt$/);

    await expect.poll(async () => readdir(downloadDirectory), { timeout: 1_000 }).not.toContain("probe_客户 资料.txt");
    expect((await http.get("/common/download/resource").set(auth()).query({ resource: "/profile/missing.txt" })).body).toEqual(Buffer.alloc(0));
  });

  it("reads and updates profile and keeps the active session synchronized", async () => {
    const initial = await http.get("/system/user/profile").set(auth());
    expect(initial.body).toMatchObject({ code: 200, roleGroup: "超级管理员", postGroup: "董事长" });
    expect(initial.body.data).not.toHaveProperty("password");

    const updated = await http.put("/system/user/profile").set(auth()).send({
      nickName: "Administrator", email: "admin.updated@example.com", phonenumber: "13700000000", sex: "0"
    });
    expect(updated.body.code).toBe(200);
    const info = await http.get("/getInfo").set(auth());
    expect(info.body.user).toMatchObject({ nickName: "Administrator", email: "admin.updated@example.com" });

    const partial = await http.put("/system/user/profile").set(auth()).send({ email: "partial@example.com" });
    expect(partial.body.code).toBe(200);
    expect(await deps.db("sys_user").where({ user_id: 1 }).first()).toMatchObject({
      nick_name: "Administrator", email: "partial@example.com", phonenumber: "13700000000", sex: "0"
    });

    const wrong = await http.put("/system/user/profile/updatePwd").set(auth()).send({ oldPassword: "wrong", newPassword: "changed123" });
    expect(wrong.body.msg).toContain("旧密码错误");
    const changed = await http.put("/system/user/profile/updatePwd").set(auth()).send({ oldPassword: "admin123", newPassword: "changed123" });
    expect(changed.body.code).toBe(200);
    expect((await http.post("/login").send({ username: "admin", password: "changed123" })).body.code).toBe(200);
  });

  it("uploads an avatar, replaces the user field, and exposes the image publicly", async () => {
    const avatar = await http.post("/system/user/profile/avatar").set(auth()).attach("avatarfile", Buffer.from("avatar-content"), "avatar.jpg");
    expect(avatar.body.imgUrl).toMatch(/^\/profile\/avatar\//);
    const user = await deps.db("sys_user").where({ user_id: 1 }).first();
    expect(user.avatar).toBe(avatar.body.imgUrl);
    expect((await http.get(avatar.body.imgUrl)).body.toString()).toBe("avatar-content");

    const rejected = await http.post("/system/user/profile/avatar").set(auth()).attach("avatarfile", Buffer.from("not-an-image"), "avatar.pdf");
    expect(rejected.body.msg).toBe("文件[avatar.pdf]后缀[pdf]不正确，请上传[bmp, gif, jpg, jpeg, png]格式");
    const empty = await http.post("/system/user/profile/avatar").set(auth()).attach("avatarfile", Buffer.alloc(0), "avatar.png");
    expect(empty.body).toEqual({ code: 500, msg: "上传图片异常，请联系管理员" });
  });

  it("keeps the previous avatar consistent when the database update fails", async () => {
    const first = await http.post("/system/user/profile/avatar").set(auth()).attach("avatarfile", Buffer.from("first-avatar"), "first.jpg");
    const oldAvatar = first.body.imgUrl as string;
    await deps.db.raw("CREATE TRIGGER block_avatar_update BEFORE UPDATE OF avatar ON sys_user WHEN OLD.user_id = 1 BEGIN SELECT RAISE(ABORT, 'avatar update blocked'); END");
    try {
      const failed = await http.post("/system/user/profile/avatar").set(auth()).attach("avatarfile", Buffer.from("second-avatar"), "second.jpg");
      expect(failed.body).toMatchObject({ code: 500 });
      expect(failed.body.msg).toContain("avatar update blocked");
      expect((await deps.db("sys_user").where({ user_id: 1 }).first()).avatar).toBe(oldAvatar);
      expect((await http.get(oldAvatar)).body.toString()).toBe("first-avatar");
      expect((await recursiveFiles(profilePath)).filter((path) => path.includes("/avatar/"))).toHaveLength(1);
    } finally {
      await deps.db.raw("DROP TRIGGER IF EXISTS block_avatar_update");
    }
  });

  it("uses the official profile uniqueness messages", async () => {
    await deps.db("sys_user").where({ user_id: 2 }).update({ email: "used@example.com", phonenumber: "13000000000" });
    const email = await http.put("/system/user/profile").set(auth()).send({ nickName: "Admin", email: "used@example.com", phonenumber: "", sex: "0" });
    expect(email.body).toEqual({ code: 500, msg: "修改用户'admin'失败，邮箱账号已存在" });
    const phone = await http.put("/system/user/profile").set(auth()).send({ nickName: "Admin", email: "", phonenumber: "13000000000", sex: "0" });
    expect(phone.body).toEqual({ code: 500, msg: "修改用户'admin'失败，手机号码已存在" });
  });
});

async function recursiveFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = await Promise.all(entries.map(async (entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? recursiveFiles(path) : [path];
  }));
  return files.flat();
}
