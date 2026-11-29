import { afterEach, expect, it, vi } from "vitest";
import { logExperienceReadFailure } from "./store-error-logging";

vi.mock("server-only", () => ({}));

afterEach(() => vi.restoreAllMocks());

it("writes one structured line containing only the operation, error name, and PostgreSQL SQLSTATE", () => {
  const output = vi.spyOn(console, "error").mockImplementation(() => {});
  logExperienceReadFailure("guest_questions_load", Object.assign(new Error("guest@example.com private message"), { code: "42703" }));
  expect(output).toHaveBeenCalledTimes(1);
  expect(JSON.parse(output.mock.calls[0]![0] as string)).toEqual({
    event: "experience_read_failed", operation: "guest_questions_load", name: "Error", code: "42703",
  });
  expect(output.mock.calls[0]![0]).not.toContain("guest@example.com");
  expect(output.mock.calls[0]![0]).not.toContain("private message");
});

it("omits unsafe names and non-PostgreSQL codes", () => {
  const output = vi.spyOn(console, "error").mockImplementation(() => {});
  logExperienceReadFailure("pool_idle_client", Object.assign(new Error("private"), { name: "Guest private@example.com", code: "ECONNRESET" }));
  expect(JSON.parse(output.mock.calls[0]![0] as string)).toEqual({
    event: "experience_read_failed", operation: "pool_idle_client", name: "Error",
  });
});
