import { expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";
import { closeTestDependencies, createTestDependencies } from "./helpers.js";

it("installs and gates equipment", async () => {
  const deps = await createTestDependencies({ CAPTCHA_ENABLED: "false" });
  try {
    const api = request(createApp(deps).callback());
    const { body } = await api.post("/login").send({ username: "admin", password: "admin123" });
    const auth = { Authorization: "Bearer " + body.token };
    expect((await api.put("/atelier/modules/equipment").set(auth).send({ enabled: true })).body.code).toBe(200);
    expect((await api.get("/business/equipment/list").set(auth)).body.code).toBe(200);
    expect((await api.get("/business/equipment/list")).body.code).toBe(401);
  } finally { await closeTestDependencies(deps); }
});
