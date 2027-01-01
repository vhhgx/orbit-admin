import { describe, expect, it } from "vitest";
import { desensitize, SensitiveType, serializeSensitive } from "../src/shared/sensitive.js";

describe("sensitive serialization", () => {
  it("matches the official masking rules", () => {
    expect(desensitize("张三丰", SensitiveType.USERNAME)).toBe("张*丰");
    expect(desensitize("secret", SensitiveType.PASSWORD)).toBe("******");
    expect(desensitize("110101199001011234", SensitiveType.ID_CARD)).toBe("1101** **** ****1234");
    expect(desensitize("13812345678", SensitiveType.PHONE)).toBe("138****5678");
    expect(desensitize("admin@example.com", SensitiveType.EMAIL)).toBe("a****@example.com");
    expect(desensitize("622202123456789123", SensitiveType.BANK_CARD)).toBe("**** **** **** **** 123");
    expect(desensitize("粤B12345", SensitiveType.CAR_LICENSE)).toBe("粤B1***5");
    expect(desensitize("粤B123456", SensitiveType.CAR_LICENSE)).toBe("粤B1****6");
  });

  it("applies nested policies without mutating input and bypasses administrators", () => {
    const input = { owner: { email: "user@example.com", phones: [{ value: "13812345678" }] }, token: "visible" };
    const policy = { owner: { email: SensitiveType.EMAIL, phones: { value: SensitiveType.PHONE } } };
    expect(serializeSensitive(input, policy)).toEqual({ owner: { email: "u****@example.com", phones: [{ value: "138****5678" }] }, token: "visible" });
    expect(serializeSensitive(input, policy, true)).toBe(input);
    expect(input.owner.email).toBe("user@example.com");
  });
});
