import type { ReactNode } from "react";

export type HostNoticeTone = "stop" | "warn" | "quiet";

const BANDS: Record<Exclude<HostNoticeTone, "quiet">, string> = {
  stop: "bg-danger-pale text-danger",
  warn: "bg-warn-pale text-warn",
};

/**
 * How strong an abnormality is (#837): `stop` (受付が止まる) and `warn` are bands, `quiet` (同期中・確認中) one muted line.
 * One action may sit at the end. `stop` is announced at once (role="alert"); the others politely (role="status").
 */
export function HostNotice({ tone, children, action }: { tone: HostNoticeTone; children: ReactNode; action?: ReactNode }) {
  const role = tone === "stop" ? "alert" : "status";
  if (tone === "quiet") {
    return <p role={role} data-host-notice={tone} className="text-meta flex flex-wrap items-center gap-x-4 gap-y-1 text-muted"><span className="min-w-0">{children}</span>{action}</p>;
  }
  return <div role={role} data-host-notice={tone} className={`text-body flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl px-5 py-4 ${BANDS[tone]}`}><span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{children}</span>{action}</div>;
}
