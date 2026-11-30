import Link from "next/link";
import { config } from "@/lib/config";
import { inquiryHref } from "@/lib/group-inquiry-entry";
import { groupInquiryOpen } from "@/lib/group-inquiry-links";
import { HOST_START_PATH, HOST_SUPPORT_PATH } from "@/lib/host/routes";
import { isHostSupportSettingsEnabled, isHostSupportSettingsPreview } from "@/lib/host/support-settings-server";
import { consoleButtonClass, HOST_HEADING, HOST_SURFACE } from "./host-ui";
import { HostPageBody, PageHead } from "./ui";

/** NIHO's public support address, used when the inquiry form is closed (same address as the sign-in error page). */
const LISTING_MAIL_HREF = "mailto:info@niho.life?subject=NIHO%20Travel%20%E4%BD%93%E9%A8%93%E3%81%AE%E6%8E%B2%E8%BC%89%E3%81%AE%E7%9B%B8%E8%AB%87";

/** Guide a signed-in account without a host to the available listing entry. */
export function HostRegisterPrompt({ title, providerNotFound = false }: { title: string; providerNotFound?: boolean }) {
  const listingHref = groupInquiryOpen() ? inquiryHref("ja", { type: "LISTING", from: "LISTING" }) : LISTING_MAIL_HREF;
  const supportUsable = isHostSupportSettingsEnabled() || isHostSupportSettingsPreview();
  const selfRegistration = config.hostSelfRegistrationEnabled;
  return (
    <HostPageBody>
      <PageHead title={title} />
      {providerNotFound ? <p role="alert" className="mb-4 rounded-2xl bg-warn-pale px-4 py-3 text-warn">指定されたホストを開けませんでした。利用できるホストを選んでください。</p> : null}
      <section aria-labelledby="no-host-heading" className={`${HOST_SURFACE} p-5 md:p-6`}>
        <h2 id="no-host-heading" className={["text-section", (`${HOST_HEADING}  `)].filter(Boolean).join(" ")}>
          まだどのホストにも属していません
        </h2>
        <p className="mt-2 text-muted">{selfRegistration ? "体験を載せたいときは、ホストとして登録してください。" : "体験を載せたいときは、まず相談してください。"}</p>
        <p className="mt-5 flex flex-wrap gap-2">
          {/* A plain link: the next screen reads the cookies and may send the person on to sign in. */}
          {selfRegistration
            ? <a href={HOST_START_PATH} className={consoleButtonClass("primary", "lg")}>ホストとして登録</a>
            : <a href={listingHref} className={consoleButtonClass("primary", "lg")}>体験の掲載を相談する</a>}
          {config.nihoWriterEnabled ? <Link href="/write" className={consoleButtonClass("secondary", "lg")}>記事を書く</Link> : null}
          {supportUsable ? <Link href={HOST_SUPPORT_PATH} className={consoleButtonClass("secondary", "lg")}>NIHOサポート設定</Link> : null}
        </p>
      </section>
    </HostPageBody>
  );
}
