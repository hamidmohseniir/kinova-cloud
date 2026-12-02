import { describe, expect, it } from "vitest";
import { redactError, redactSecret } from "./redact.js";

const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789ABCD";

describe("redactSecret", () => {
  it("removes the exact secret", () => {
    const output = redactSecret(`Authorization failed for ${TOKEN}`, TOKEN);
    expect(output).not.toContain(TOKEN);
    expect(output).toContain("[REDACTED]");
  });

  it("redacts bearer tokens and long tokens without a known secret", () => {
    const output = redactSecret(`curl -H "Authorization: Bearer ${TOKEN}"`);
    expect(output).not.toContain(TOKEN);
    expect(output).toContain("Bearer [REDACTED]");
  });

  it("does not redact ordinary identifiers such as UUIDs", () => {
    const uuid = "123e4567-e89b-12d3-a456-426614174000";
    expect(redactSecret(`database ${uuid} ready`)).toContain(uuid);
  });

  it("leaves short text unchanged", () => {
    expect(redactSecret("simple message")).toBe("simple message");
  });

  it("redacts error messages", () => {
    const message = redactError(new Error(`failed with ${TOKEN}`), TOKEN);
    expect(message).not.toContain(TOKEN);
  });
});
