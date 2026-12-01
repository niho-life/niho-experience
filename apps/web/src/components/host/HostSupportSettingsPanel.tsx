import Link from "next/link";
import type { HostProviderRole } from "@/lib/host/providers";
import { hostSupportPath } from "@/lib/host/routes";
import { FieldSection } from "./fields";
import { hostActionClass } from "./host-ui";

/** `standalone`: the screen is the NIHOサポート item itself (its page has that title), so no card and no second title (#844). */
export function HostSupportSettingsPanel({ providerId, role, standalone = false }: { providerId: string; role: HostProviderRole | null; preview: boolean; standalone?: boolean }) {
  const owner = role === "OWNER";
  const body = <>
    <p className="text-body text-muted">サポートの利用条件と手数料は、体験の設定とは分けて確認・変更します。</p>
    <p className="mt-3">{owner ? <Link href={hostSupportPath("EXPERIENCE_PROVIDER", providerId)} className={hostActionClass("outline", { small: true })}>NIHOサポート設定を開く</Link> : <span className="text-meta text-muted">この設定は現在のオーナーが確認できます。</span>}</p>
  </>;
  if (standalone) return <section id="settings-support" aria-label="NIHOサポート">{body}</section>;
  return <div className="mb-3.5"><FieldSection id="settings-support" title="NIHOサポート">{body}</FieldSection></div>;
}
