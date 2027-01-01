import request from "supertest";
import { writeFile } from "node:fs/promises";
import { createApp } from "../src/app.js";
import { createTestDependencies, closeTestDependencies } from "../test/helpers.js";
import { GeneratorService } from "../src/modules/generator/generator.service.js";

// Reproduce the equipment ledger through the public generator contract in a disposable database.
const output = process.argv[2];
if (!output) throw new Error("请指定 ZIP 输出文件");
const deps = await createTestDependencies({ CAPTCHA_ENABLED: "false" });
try {
  const api = request(createApp(deps).callback());
  const { body } = await api.post("/login").send({ username: "admin", password: "admin123" });
  const auth = { Authorization: "Bearer " + body.token };
  await deps.db.schema.createTable("biz_equipment", t => {
    t.increments("equipment_id");
    t.string("equipment_name", 100).notNullable();
    t.string("asset_no", 60).notNullable();
    t.string("location", 120);
    t.string("status", 1).notNullable();
    t.text("remark");
  });
  const added = await api.post("/tool/gen/importTable?tables=biz_equipment&tplWebType=web").set(auth);
  if (added.body.code !== 200) throw new Error(added.body.msg);
  const { table_id } = await deps.db("gen_table").where("table_name", "biz_equipment").first();
  const detail = (await api.get("/tool/gen/" + table_id).set(auth)).body.data;
  const names = ["设备编号", "设备名称", "资产编码", "安装地点", "使用状态", "备注"];
  const saved = await api.put("/tool/gen").set(auth).send({
    ...detail.info, businessName: "equipment", functionName: "设备台账", tableComment: "设备信息",
    columns: detail.rows.map((row: Record<string, unknown>, i: number) => ({
      ...row, columnComment: names[i], dictType: i === 4 ? "sys_normal_disable" : ""
    }))
  });
  if (saved.body.code !== 200) throw new Error(saved.body.msg);
  await writeFile(output, await new GeneratorService(deps).zip(["biz_equipment"]), { flag: "wx" });
  console.log("设备模块生成成功", output);
} finally { await closeTestDependencies(deps); }
