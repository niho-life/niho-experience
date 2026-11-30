import type { NihoIdentityStatus } from "@niho-experience/experience-store";
import { HOST_NIHO_IDENTITY_PATH } from "@/lib/host/routes";
import { NIHO_IDENTITY_OUTCOMES, type NihoIdentityOutcome } from "@/lib/host/niho-identity";
import { consoleButtonClass } from "./host-ui";

/** `null`: nothing is bound; `"error"`: the store could not say. The NIHO user ID is never part of it. */
export type NihoAccountRowStatus = NihoIdentityStatus | null | "error";

function Hidden({ providerId }: { providerId: string | null }) {
  return (
    <>
      <input type="hidden" name="action" value="link" />
      {providerId ? <input type="hidden" name="providerId" value={providerId} /> : null}
    </>
  );
}

/**
 * Only an unbound host sees the recovery row. Bound accounts have no binding status or unlink action in the account UI.
 */
export function HostNihoAccountRow({ providerId, status, outcome }: { providerId: string | null; status: NihoAccountRowStatus; outcome: NihoIdentityOutcome | null }) {
  const notice = outcome ? NIHO_IDENTITY_OUTCOMES[outcome] : null;
  return (
    <div className="grid gap-2.5">
      {notice ? (
        <p role={notice.tone === "problem" ? "alert" : "status"} className={`rounded-xl p-3 ${notice.tone === "problem" ? "bg-warn-pale text-warn" : "bg-info-pale text-ink"}`}>{notice.text}</p>
      ) : null}
      {status === "error" ? (
        <p role="alert" className="text-danger">アカウントを確認できません。時間をおいて、ページを読み込み直してください。</p>
      ) : status === null ? (
        <form method="post" action={HOST_NIHO_IDENTITY_PATH} data-niho-navigation-form>
          <Hidden providerId={providerId} />
          <button type="submit" className={consoleButtonClass("secondary", "sm")}>NIHO アカウントでログインできるようにする</button>
        </form>
      ) : null}
    </div>
  );
}
