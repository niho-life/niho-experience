import Link from "next/link";
import type { HostProviderRole } from "@/lib/host/providers";
import { hostSettingsSectionPath } from "@/lib/host/settings-navigation";
import { FieldSection } from "./fields";
import { hostActionClass } from "./host-ui";

/**
 * 設定の「すべて」の一覧（`?section=all`）に置く、売り方への入口（#940。以前の NIHOサポート）。売り方は体験ごとに、体験の「販売プラン」で選ぶ。
 * `standalone`: the screen is this item itself (its page has that title), so no card and no second title (#844).
 */
export function HostSupportSettingsPanel({ providerId, role, standalone = false }: { providerId: string; role: HostProviderRole | null; preview: boolean; standalone?: boolean }) {
  const owner = role === "OWNER";
  const body = <>
    <p className="text-body text-muted">売り方は、体験ごとに、体験の「販売プラン」で選びます。体験ごとの売り方は「売り方」で見られます。</p>
    <p className="mt-3">{owner ? <Link href={hostSettingsSectionPath(providerId, "sales")} className={hostActionClass("outline", { small: true })}>売り方を開く</Link> : <span className="text-meta text-muted">この設定は現在のオーナーが確認できます。</span>}</p>
  </>;
  if (standalone) return <section id="settings-support" aria-label="売り方">{body}</section>;
  return <div className="mb-3.5"><FieldSection id="settings-support" title="売り方">{body}</FieldSection></div>;
}
