import { describe, expect, it } from "vitest";
import { loadError, shownSupportChoice } from "./HostExperienceSupportSettings";

describe("NIHOサポート of a host (#868)", () => {
  it("shows the setting that stands as chosen, so an ON setting is not an unchosen radio", () => {
    expect(shownSupportChoice(null, { supportEnabled: true }, true)).toBe(true);
    expect(shownSupportChoice(null, { supportEnabled: false }, true)).toBe(false);
    // Nothing is shown as chosen without a current consent (it must be given again), or before anything is read.
    expect(shownSupportChoice(null, { supportEnabled: true }, false)).toBeNull();
    expect(shownSupportChoice(null, null, false)).toBeNull();
    // What the person picks wins.
    expect(shownSupportChoice(false, { supportEnabled: true }, true)).toBe(false);
    expect(shownSupportChoice(true, null, false)).toBe(true);
  });

  it("does not say the input is kept when the read itself failed", () => {
    for (const status of [0, 500, 503]) expect(loadError(status)).not.toContain("入力は残しています");
    expect(loadError(401)).toContain("ログインし直して");
    expect(loadError(403)).toContain("オーナー");
  });
});
