import type { ReactNode } from "react";
import type { StatusLabel } from "@/host/status";
import { FieldSection } from "./fields";
import { StatusPill } from "./ui";

/**
 * One group of settings (#868). Inside the all-in-one view it is a titled card among the others. On a screen that is that item alone, its page already
 * has the title, so the group is drawn without a frame and without the title again (host-airy-v1 SettingsNotify.html): the state on top, then the rows
 * divided by lines, all from the same left edge and width as every other item's screen. The region keeps its name.
 */
export function HostSettingsSection({ id, title, status = null, standalone = false, children }: {
  id?: string;
  title: string;
  status?: StatusLabel | null;
  standalone?: boolean;
  children: ReactNode;
}) {
  if (!standalone) return <FieldSection id={id} title={title} status={status}>{children}</FieldSection>;
  return (
    <section id={id} aria-label={title}>
      {status ? <div className="mb-3"><StatusPill status={status} /></div> : null}
      <div className="border-t border-line">{children}</div>
    </section>
  );
}
