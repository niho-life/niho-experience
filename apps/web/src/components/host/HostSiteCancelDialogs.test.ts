import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SITE_CANCEL_RESULT_UNKNOWN_TEXT, siteOtaStayLines } from "@/host/site-bookings";
import type { HostBooking } from "@/host/types";
import { SiteCancelResultUnknown, SiteSessionCancelDialog } from "./HostSiteCancelDialogs";

const render = (element: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(element).replace(/<!-- -->/g, "");
const dialog = (otaStay?: readonly string[]) => render(createElement(SiteSessionCancelDialog, { when: "11/5（木）10:00", bookings: 2, refundYen: 8000, otaStay, onConfirm: () => undefined, onClose: () => undefined }));

describe("この回を中止する's confirmation (#865)", () => {
  it("says which reservation sites' guests stay booked, with the site's name and how many", () => {
    const guest = (siteLabel: string): Parameters<typeof siteOtaStayLines>[0][number] => ({ status: "confirmed", ota: { siteLabel } as NonNullable<HostBooking["ota"]> });
    const html = dialog(siteOtaStayLines([guest("Airbnb"), guest("Airbnb"), guest("GetYourGuide")]));
    expect(html).toContain("Airbnb の 2 件は取り消されません。Airbnb で取り消してください。");
    expect(html).toContain("GetYourGuide の 1 件は取り消されません。GetYourGuide で取り消してください。");
    // Before the reasons, where the host decides.
    expect(html.indexOf("Airbnb の 2 件")).toBeLessThan(html.indexOf("取消理由"));
  });

  it("adds nothing when every guest was booked here", () => {
    expect(dialog()).not.toContain("取り消されません");
    expect(dialog([])).not.toContain("予約サイトの予約");
  });

  it("keeps what it says about the bookings made here", () => {
    const html = dialog();
    expect(html).toContain("確定している 2 件の予約を取り消して、合計 ¥8,000 を全額返金します");
    expect(html).toContain("2 件を取り消して中止する");
  });
});

describe("取消 whose result is not known (#865)", () => {
  it("says it may have gone through with its refund, and offers only to read the state again", () => {
    const html = render(createElement(SiteCancelResultUnknown));
    expect(html).toContain(SITE_CANCEL_RESULT_UNKNOWN_TEXT);
    expect(html).toContain('role="alert"');
    expect(html).toContain("読み直す");
    // Nothing here sends the cancellation a second time.
    expect(html).not.toContain("取り消");
    expect(html.match(/<button/g)).toHaveLength(1);
  });
});
