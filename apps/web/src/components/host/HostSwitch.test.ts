import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SwitchRow } from "./fields";
import { HostSwitch } from "./HostSwitch";

describe("HostSwitch", () => {
  it("is a native checkbox with role=switch, named by the caller", () => {
    const html = renderToStaticMarkup(createElement(HostSwitch, { id: "s", checked: true, "aria-label": "通知" }));
    expect(html).toContain('type="checkbox"');
    expect(html).toContain('role="switch"');
    expect(html).toContain('aria-label="通知"');
    expect(html).toContain("checked");
  });
  it("is disabled when told to", () => {
    expect(renderToStaticMarkup(createElement(HostSwitch, { id: "s", checked: false, disabled: true }))).toContain("disabled");
  });
  it("is what SwitchRow draws: same track, same label wiring", () => {
    const row = renderToStaticMarkup(createElement(SwitchRow, { id: "n", label: "通知", checked: false, onChange: () => undefined }));
    const bare = renderToStaticMarkup(createElement(HostSwitch, { id: "n", checked: false }));
    expect(row.replace(/ aria-hidden="true"/g, "")).toContain(bare.replace(/ aria-hidden="true"/g, ""));
    expect(row).toContain('for="n"');
  });
  it("keeps SwitchRow's lock: locked is disabled and described", () => {
    const html = renderToStaticMarkup(createElement(SwitchRow, { id: "n", label: "通知", checked: true, locked: "止められません" }));
    expect(html).toContain("disabled");
    expect(html).toContain('aria-describedby="n-locked"');
  });
});
