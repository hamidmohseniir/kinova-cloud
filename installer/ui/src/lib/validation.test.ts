import { describe, expect, it } from "vitest";
import { validateAdministrator, validateTokenInput } from "./validation";

const validForm = {
  email: "owner@example.com",
  name: "Family Owner",
  password: "correct-horse-battery",
  confirmPassword: "correct-horse-battery",
};

describe("validateTokenInput", () => {
  it("accepts a plausible token", () => {
    expect(validateTokenInput("cf_1234567890abcdef")).toBeNull();
  });

  it("rejects empty and whitespace tokens", () => {
    expect(validateTokenInput("")).not.toBeNull();
    expect(validateTokenInput("   ")).not.toBeNull();
    expect(validateTokenInput("abc def ghi jkl")).not.toBeNull();
  });

  it("rejects short tokens", () => {
    expect(validateTokenInput("short")).not.toBeNull();
  });
});

describe("validateAdministrator", () => {
  it("accepts a valid administrator", () => {
    expect(validateAdministrator(validForm)).toEqual({ ok: true, errors: {} });
  });

  it("flags an invalid email", () => {
    const result = validateAdministrator({ ...validForm, email: "not-an-email" });
    expect(result.ok).toBe(false);
    expect(result.errors.email).toBeDefined();
  });

  it("requires a name", () => {
    const result = validateAdministrator({ ...validForm, name: " " });
    expect(result.ok).toBe(false);
    expect(result.errors.name).toBeDefined();
  });

  it("requires a 12 character password", () => {
    const result = validateAdministrator({ ...validForm, password: "short", confirmPassword: "short" });
    expect(result.ok).toBe(false);
    expect(result.errors.password).toBeDefined();
  });

  it("requires matching passwords", () => {
    const result = validateAdministrator({ ...validForm, confirmPassword: "something-else" });
    expect(result.ok).toBe(false);
    expect(result.errors.confirmPassword).toBeDefined();
  });
});
