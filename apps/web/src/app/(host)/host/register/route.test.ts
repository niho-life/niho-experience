import { describe, expect, it, vi } from "vitest";

const config = vi.hoisted(() => ({ hostSelfRegistrationEnabled: false }));
vi.mock("@/lib/config", () => ({ config }));
vi.mock("next/navigation", () => ({ redirect: (href: string) => { throw new Error(href); } }));

import { GET } from "./route";

describe("/host/register (#712)", () => {
  it("uses the host entry while registration is closed", () => {
    expect(GET).toThrow(/^\/host$/);
  });

  it("uses the current registration path without first requiring a host session", () => {
    config.hostSelfRegistrationEnabled = true;
    expect(GET).toThrow(/^\/host\/start$/);
  });
});
