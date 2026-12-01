import { describe, expect, it } from "vitest";
import { googleBusyWindow } from "./google-busy-window";

describe("the Google busy window", () => {
  it("is three months back to a year ahead, with what can be booked as the core", () => {
    expect(googleBusyWindow(Date.parse("2026-12-01T09:45:00.000Z"))).toEqual({
      fromUtc: "2026-08-31T09:45:00.000Z",
      coreFromUtc: "2026-11-30T09:45:00.000Z",
      coreToUtc: "2027-03-01T09:45:00.000Z",
      toUtc: "2027-12-02T09:45:00.000Z",
    });
  });

  it("refuses a time that is not one", () => {
    expect(() => googleBusyWindow(Number.NaN)).toThrow(TypeError);
  });
});
