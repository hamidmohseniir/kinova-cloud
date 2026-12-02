import { describe, expect, it } from "vitest";
import { parseRoute, routeHref } from "./router";

describe("parseRoute", () => {
  it("defaults to the dashboard for an empty hash", () => {
    expect(parseRoute("")).toEqual({ page: "dashboard", path: "/" });
    expect(parseRoute("#/")).toEqual({ page: "dashboard", path: "/" });
  });

  it("parses a known page", () => {
    expect(parseRoute("#/members")).toEqual({ page: "members", path: "/members" });
  });

  it("parses a detail id", () => {
    expect(parseRoute("#/conversations/c2")).toEqual({
      page: "conversations",
      id: "c2",
      path: "/conversations/c2",
    });
  });

  it("marks unknown routes as not found without losing the path", () => {
    expect(parseRoute("#/unknown/thing")).toEqual({ page: "notfound", path: "/unknown/thing" });
  });
});

describe("routeHref", () => {
  it("normalizes paths with a leading slash", () => {
    expect(routeHref("/logs")).toBe("#/logs");
    expect(routeHref("logs")).toBe("#/logs");
  });
});
