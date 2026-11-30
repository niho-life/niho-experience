import type { Metadata } from "next";
import type { AdminAssignmentRow, AgentPayoutRepository, ExperienceSettlementSummary, ExperienceSupportNotification, ManagedBookingApprovalPage, SupportEnabledBookingsPage, SupportQueue } from "@niho-experience/experience-store";
import type { ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { adminSiteBookingsPreview } from "@/admin/site-bookings-preview";
import { AdminSiteBookings } from "@/components/admin/AdminSiteBookings";
import { AdminAgentPayoutAttention } from "@/components/admin/AdminAgentPayoutAttention";
import { AdminBookingApprovals } from "@/components/admin/AdminBookingApprovals";
import { AdminOccurrenceAssignments } from "@/components/admin/AdminOccurrenceAssignments";
import { AdminOfficeMessages } from "@/components/admin/AdminOfficeMessages";
import { config } from "@/lib/config";
import { isAdminHttp, isAdminPreview, loadAdminHttpSession } from "@/lib/admin/server";
import { agentPayoutRepository, bookingCancellations, experienceSupportRepository, managedBookingApprovalRepository, occurrenceAssignmentRepository, officeThreads } from "@/lib/experience/store-server";
import { operatorBookingChangesEnabled } from "@/lib/experience/operator-booking-change";

export const metadata: Metadata = { title: "予約 | NIHO 管理" };
export const dynamic = "force-dynamic";

/**
 * サイト予約 (#285 slice 7): the bookings made on this site that need NIHO support (取消の依頼, 確認待ちの支払い, 返金の
 * 要対応) and support's actions on them, and the bookings accepted with support ON (#121/#128) to open one that is not in
 * the queue. Signed in through the Admin console (the layout shows the other states). In mock mode with
 * ADMIN_SITE_BOOKINGS_PREVIEW_ENABLED, synthetic data for Playwright, whose browser stubs answer the API.
 */
export default async function AdminSiteBookingsPage() {
  if (isAdminPreview() && config.adminSiteBookingsPreviewEnabled) {
    const preview = adminSiteBookingsPreview();
    return <AdminSiteBookings initial={preview.queue} supportBookings={preview.supportBookings} notifications={preview.notifications} />;
  }
  if (!config.guestBookingEnabled || !isAdminHttp()) notFound();
  const loaded = await loadAdminHttpSession();
  if (loaded.status !== "ok") return null;
  const cancellations = bookingCancellations();
  const support = experienceSupportRepository();
  const failed = <main className="mx-auto max-w-3xl px-4 py-10"><p role="alert">サイト予約を読み込めませんでした。時間をおいて、もう一度お試しください。</p></main>;
  if (!cancellations || !support) return failed;
  let queue: SupportQueue;
  let supportBookings: SupportEnabledBookingsPage;
  let notifications: ExperienceSupportNotification[];
  let settlements: ExperienceSettlementSummary[];
  let approvalRequests: ManagedBookingApprovalPage | null = null;
  try {
    queue = await cancellations.supportQueue({ limit: 100 });
    [supportBookings, notifications, settlements] = await Promise.all([
      cancellations.supportEnabledBookings(),
      support.listNotifications({ actorId: loaded.actor.id }, { limit: 50 }),
      support.listAdminSummaries(100),
    ]);
  } catch {
    return failed;
  }
  const approvalsEnabled = config.managedSalesWebhooksEnabled && (config.nihoSupportSalesEnabled || config.managedSalesEnabled);
  if (approvalsEnabled) {
    try { approvalRequests = await managedBookingApprovalRepository(config.nihoSupportSalesEnabled ? "NIHO_SUPPORT_15" : "MANAGED_20")?.listPending({ actorId: loaded.actor.id }) ?? null; }
    catch { /* The refund and cancellation queue remains available independently. */ }
  }
  // 開催回の担当 (#535 v0): independent of the approval list; a read failure leaves the rest of the page as it is.
  let assignmentRows: readonly AdminAssignmentRow[] | null = null;
  const assignmentsEnabled = config.occurrenceAssignmentEnabled && config.managedSalesEnabled;
  if (assignmentsEnabled) {
    try { assignmentRows = await occurrenceAssignmentRepository()?.adminList({ actorId: loaded.actor.id }) ?? null; }
    catch { /* The queues below remain available. */ }
  }
  const assignments = assignmentRows ? <AdminOccurrenceAssignments initial={assignmentRows} /> : assignmentsEnabled ? <p role="alert">開催回の担当を読み込めませんでした。ページを再読み込みしてください。</p> : null;
  const approvals = approvalRequests ? <AdminBookingApprovals initial={approvalRequests} /> : approvalsEnabled ? <p role="alert">承認待ちの申込を読み込めませんでした。ページを再読み込みしてください。</p> : null;
  // 承認待ちと開催回の担当は「要対応」の先頭に入る (#542 S3)。それぞれが自分の件数を一覧へ知らせる (admin-todo-slot.tsx)。
  // 代理受領の送金 (#725, 3b-2): what needs a person, on its own flag; a read failure leaves the rest as it is.
  let payoutItems: Awaited<ReturnType<AgentPayoutRepository["listAttention"]>> | null = null;
  let payoutFailed = false;
  if (config.hostAgentPayoutsEnabled) {
    try { payoutItems = await agentPayoutRepository()?.listAttention() ?? []; }
    catch { payoutFailed = true; }
  }
  const payoutAttention: ReactNode = payoutFailed
    ? <p role="alert">ホストへの送金の確認一覧を読み込めませんでした。ページを再読み込みしてください。</p>
    : payoutItems ? <AdminAgentPayoutAttention items={payoutItems} /> : null;
  const threads = config.nihoSupportSalesEnabled ? await officeThreads()?.inbox().catch(() => null) : null;
  const office = threads ? <AdminOfficeMessages initial={threads} /> : config.nihoSupportSalesEnabled ? <p role="alert">事務局の問い合わせを読み込めませんでした。ページを再読み込みしてください。</p> : null;
  const supportPayouts = config.nihoSupportSalesEnabled ? <section className="rounded-xl border border-line p-4"><h2 className="font-extrabold">NIHOサポートの月次報酬</h2><p className="mt-1 text-sm text-muted">終了した開催月の報酬statementと要確認を確認します。</p><Link href="/admin/support-payouts" className="mt-2 inline-block text-sm font-extrabold underline underline-offset-2">月次報酬を開く</Link></section> : null;
  const todoSlot = approvals || assignments || payoutAttention || office || supportPayouts ? <div className="grid gap-3 [&>section]:mt-0">{approvals}{assignments}{payoutAttention}{office}{supportPayouts}</div> : null;
  const todoSlotCount = (approvalRequests?.requests.length ?? 0) + (assignmentRows?.filter((row) => row.status === "OPEN").length ?? 0);
  return <AdminSiteBookings initial={queue} supportBookings={supportBookings} notifications={notifications} settlements={settlements}
    operatorBookingChangesAvailable={operatorBookingChangesEnabled()} managedCompensationAvailable={config.managedSalesWebhooksEnabled} agentPayoutsAvailable={config.hostAgentPayoutsEnabled} agentPayoutsPaused={config.hostAgentPayoutsPaused} todoSlot={todoSlot} todoSlotCount={todoSlotCount} />;
}
