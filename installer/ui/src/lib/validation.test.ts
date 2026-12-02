import { describe, expect, it } from "vitest";
import { copy } from "../i18n";
import { validateAdministrator, validateCredentials, type CredentialForm } from "./validation";

const baseCredentials: CredentialForm = {
  mode: "globalApiKey",
  email: "owner@example.com",
  apiKey: "0123456789abcdef0123456789abcdef",
  token: "",
};

const validAdministrator = {
  email: "owner@example.com",
  name: "Family Owner",
  password: "correct-horse-battery",
  confirmPassword: "correct-horse-battery",
};

describe("validateCredentials", () => {
  it("accepts a complete Global API Key form", () => {
    expect(validateCredentials(baseCredentials)).toEqual({ ok: true, errors: {} });
  });

  it("requires the account email and a valid address", () => {
    expect(validateCredentials({ ...baseCredentials, email: "" }).errors.email).toBe(
      copy.en.validation.emailRequired,
    );
    expect(validateCredentials({ ...baseCredentials, email: "not-an-email" }).errors.email).toBe(
      copy.en.validation.emailInvalid,
    );
  });

  it("requires a plausible Global API Key without whitespace", () => {
    expect(validateCredentials({ ...baseCredentials, apiKey: "" }).errors.apiKey).toBe(
      copy.en.validation.apiKeyRequired,
    );
    expect(validateCredentials({ ...baseCredentials, apiKey: "short" }).errors.apiKey).toBe(
      copy.en.validation.apiKeyShort,
    );
    expect(
      validateCredentials({ ...baseCredentials, apiKey: "abcdefgh ijklmnop" }).errors.apiKey,
    ).toBe(copy.en.validation.apiKeyWhitespace);
  });

  it("validates API Token mode without requiring an email", () => {
    const form: CredentialForm = {
      mode: "apiToken",
      email: "",
      apiKey: "",
      token: "cf_1234567890abcdef",
    };
    expect(validateCredentials(form)).toEqual({ ok: true, errors: {} });
    expect(validateCredentials({ ...form, token: "   " }).errors.token).toBe(
      copy.en.validation.tokenRequired,
    );
    expect(validateCredentials({ ...form, token: "short" }).errors.token).toBe(
      copy.en.validation.tokenShort,
    );
    expect(validateCredentials({ ...form, token: "abc def ghi jkl" }).errors.token).toBe(
      copy.en.validation.tokenWhitespace,
    );
  });

  it("uses Persian messages for the Persian locale", () => {
    const result = validateCredentials(
      { ...baseCredentials, email: "", apiKey: "" },
      copy.fa.validation,
    );
    expect(result.ok).toBe(false);
    expect(result.errors.email).toBe(copy.fa.validation.emailRequired);
    expect(result.errors.apiKey).toBe(copy.fa.validation.apiKeyRequired);
  });
});

describe("validateAdministrator", () => {
  it("accepts a valid administrator", () => {
    expect(validateAdministrator(validAdministrator)).toEqual({ ok: true, errors: {} });
  });

  it("flags an invalid email", () => {
    const result = validateAdministrator({ ...validAdministrator, email: "not-an-email" });
    expect(result.ok).toBe(false);
    expect(result.errors.email).toBeDefined();
  });

  it("requires a name", () => {
    const result = validateAdministrator({ ...validAdministrator, name: " " });
    expect(result.ok).toBe(false);
    expect(result.errors.name).toBeDefined();
  });

  it("requires a 12 character password", () => {
    const result = validateAdministrator({
      ...validAdministrator,
      password: "short",
      confirmPassword: "short",
    });
    expect(result.ok).toBe(false);
    expect(result.errors.password).toBeDefined();
  });

  it("requires matching passwords", () => {
    const result = validateAdministrator({
      ...validAdministrator,
      confirmPassword: "something-else",
    });
    expect(result.ok).toBe(false);
    expect(result.errors.confirmPassword).toBeDefined();
  });
});
