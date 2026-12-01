import { describe, expect, it } from "vitest";
import { sellerLeaveMode } from "./HostSellerDisclosureLeave";

describe("seller disclosure leave guard (#844)", () => {
  it("does not ask when nothing is typed, in flight or unknown", () => {
    expect(sellerLeaveMode({ busy: false, pending: false, dirty: false })).toBeNull();
  });

  it("asks before leaving typed text that is not saved", () => {
    expect(sellerLeaveMode({ busy: false, pending: false, dirty: true })).toBe("dirty");
  });

  it("keeps the person on the screen while a save is in flight, even with text typed", () => {
    expect(sellerLeaveMode({ busy: true, pending: true, dirty: true })).toBe("saving");
    expect(sellerLeaveMode({ busy: true, pending: false, dirty: false })).toBe("saving");
  });

  it("asks about an unknown result before about unsaved text: the same body can still be re-sent", () => {
    expect(sellerLeaveMode({ busy: false, pending: true, dirty: true })).toBe("unknown");
    expect(sellerLeaveMode({ busy: false, pending: true, dirty: false })).toBe("unknown");
  });
});
