import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { renderDefinition } from "../src/modules/generator/native.js";
import { definition } from "../src/extensions/equipment/definition.generated.js";
import { closeTestDependencies, createTestDependencies } from "./helpers.js";
import ExcelJS from "exceljs";

describe("native generation", () => {
  it("regenerates typed resources from metadata only and validates supported targets", () => {
    const zip = renderDefinition(definition);
    expect(zip.preview["src/extensions/equipment/module.json"]).toBe(JSON.stringify(definition, null, 2) + "\n");
    expect(Object.keys(zip.files)).toHaveLength(7);
    expect(() => renderDefinition({ ...definition, table: "sys_user" })).toThrow();
    expect(() => renderDefinition({ ...definition, id: "../outside" })).toThrow();
    expect(() => renderDefinition({ ...definition, fields: [...definition.fields, definition.fields[0]] })).toThrow();
  });
  it("scopes generated details, CRUD and exports to authorized records and blocks stale writes", async () => {
    const deps = await createTestDependencies({ CAPTCHA_ENABLED: "false" });
    const api = request(createApp(deps).callback());
    const login = async (username: string) => ({ Authorization: "Bearer " + (await api.post("/login").send({ username, password: "admin123" })).body.token });
    const admin = await login("admin");
    const base = "/business/equipment";
    const toggle = (enabled: boolean) => api.put("/atelier/modules/equipment").set(admin).send({ enabled });
    try {
      expect((await api.get(base + "/list").set(admin)).body.code).toBe(403);
      const installed = (await toggle(true)).body;
      expect(installed.code, installed.msg).toBe(200);
      const grant = async (action: string) => {
        const menu = await deps.db("sys_menu").where("perms", "business:equipment:" + action).first();
        await deps.db("sys_role_menu").insert({ role_id: 2, menu_id: menu.menu_id });
      };
      await grant("list");
      await grant("query");
      await grant("add");
      await deps.db("sys_role").where("role_id", 2).update({ data_scope: "5" });
      const staff = await login("ry");
      const data = { equipmentName: "空压机", assetNo: "A01", status: "0" };
      expect((await api.post(base).set(admin).send({ ...data, status: "3" })).body.code).not.toBe(200);
      const first = (await api.post(base).set(admin).send(data)).body.data.equipmentId;
      const second = (await api.post(base).set(staff).send({ ...data, assetNo: "A02" })).body.data.equipmentId;
      expect((await api.get(base + "/list").set(admin)).body.total).toBe(2);
      expect((await api.get(base + "/list").set(staff)).body.rows).toMatchObject([{ assetNo: "A02" }]);
      expect((await api.get(base + "/" + first).set(staff)).body.code).toBe(403);
      expect((await api.post(base + "/export").set(staff)).body.code).toBe(403);
      await grant("export");
      const book = new ExcelJS.Workbook();
      const file = await api.post(base + "/export").set(staff).buffer(true).parse((res, next) => {
        const chunks: Buffer[] = [];
        res.on("data", c => chunks.push(c));
        res.on("end", () => next(null, Buffer.concat(chunks)));
      });
      await book.xlsx.load(file.body);
      expect(book.worksheets[0]?.rowCount).toBe(2);
      expect(book.worksheets[0]?.getCell("C2").value).toBe("A02");
      const update = { ...data, equipmentId: second, revision: 1, location: "东楼" };
      expect((await api.put(base).set(admin).send(update)).body.code).toBe(200);
      expect((await api.put(base).set(admin).send(update)).body.code).toBe(409);
      expect((await toggle(false)).body.code).toBe(200);
      expect((await api.post(base + "/export").set(admin)).body.code).toBe(403);
      expect((await toggle(true)).body.code).toBe(200);
      expect((await api.get(base + "/" + second).set(staff)).body.data.location).toBe("东楼");
    } finally { await closeTestDependencies(deps); }
  });
});
