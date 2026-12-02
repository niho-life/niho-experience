import type { Metadata } from "next";
import { HostCalendarWorkspace } from "@/components/host/HostCalendarWorkspace";
import { HostRegisterPrompt } from "@/components/host/HostRegisterPrompt";
import { HOST_BOOKINGS_PATH } from "@/lib/host/routes";
import { resolveCalendarContext } from "@/lib/experience/calendar-actor";
import { nihoIdOrNull } from "@/lib/host/providers";
import { withShownHost } from "@/host/shown-host";

export const metadata: Metadata = { title: "カレンダー" };

type SearchParams = Record<string, string | string[] | undefined>;

async function HostCalendarPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const query = await searchParams;
  const context = await resolveCalendarContext(query);
  if (!context) return null;
  if (!context.choice) return <HostRegisterPrompt title="カレンダー" providerNotFound={context.providerNotFound} />;
  const googleNotice = query.google === "failed" ? "Google カレンダーを接続できませんでした。もう一度お試しください。" : query.google === "sync-failed" ? "接続しましたが、予定を確認できませんでした。確認できるまで新しい予約は停止します。" : null;
  const initialExperienceId = nihoIdOrNull(query.experience);
  const choice = context.choice;
  const notices = [
    context.providerNotFound ? "指定されたホストは開けません。利用できるカレンダーを表示しています。" : null,
    choice.kind === "MEMBER" ? googleNotice : null,
  ].filter((text): text is string => text !== null);
  return <HostCalendarWorkspace
    key={`${choice.id}:${initialExperienceId ?? ""}`}
    providerId={choice.id}
    initialExperienceId={initialExperienceId}
    canOpenBookings={choice.kind === "MEMBER" ? choice.memberRole !== "EDITOR" : Boolean(choice.screens?.includes(HOST_BOOKINGS_PATH))}
    canOpenProduct={choice.kind === "MEMBER"}
    pageNotices={notices}
  />;
}

// The frame takes its host from the page it is around (#964).
export default withShownHost(HostCalendarPage);
