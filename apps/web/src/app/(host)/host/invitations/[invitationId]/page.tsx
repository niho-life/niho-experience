import type { Metadata } from "next";
import { cookies } from "next/headers";
import { ProductOperatorInvitation } from "@/components/host/ProductOperatorInvitation";
import { ProductOperatorInvitationUnusableError, type ProductOperatorInvitationProblem } from "@niho-experience/experience-store";

type InvitationProblem = ProductOperatorInvitationProblem | "unavailable";
import { productOperatorRepository } from "@/lib/experience/store-server";
import { decodeOperatorInvitationCookie, decodeOperatorInvitationIdentityCookie, OPERATOR_INVITATION_COOKIE, OPERATOR_INVITATION_IDENTITY_COOKIE } from "@/lib/host/operator-invitation-cookie";
import { hostInvitationLoginPath, invitationIdOrNull, withQuery } from "@/lib/host/routes";
import { config } from "@/lib/config";
import { loadHostProviders, readHostSession, requireHostConsole } from "@/lib/host/server";

export const metadata: Metadata = { title: "体験への招待", robots: { index: false, follow: false } };

export default async function InvitationPage({ params }: { params: Promise<{ invitationId: string }> }) {
  requireHostConsole();
  const invitationId = invitationIdOrNull((await params).invitationId);
  if (!invitationId) return <ProductOperatorInvitation invitationId="invalid" prepared={false} loginHref={null} detail={null} />;
  const cookieJar = await cookies();
  const raw = cookieJar.get(OPERATOR_INVITATION_COOKIE)?.value;
  const prepared = decodeOperatorInvitationCookie(raw);
  const matches = prepared?.invitationId === invitationId;
  if (!matches) return <ProductOperatorInvitation emailLogin={config.hostAccountsEnabled} nihoLogin={config.hostNihoLoginEnabled} invitationId={invitationId} prepared={false} loginHref={null} detail={null} />;
  // 「別のアカウントでログインする」 asks NIHO for its account choice too (#632), as the other invitations' do.
  const switchHref = withQuery(hostInvitationLoginPath(invitationId), { switch: config.nihoLoginPromptEnabled ? "1" : null });
  const pendingIdentity = decodeOperatorInvitationIdentityCookie(cookieJar.get(OPERATOR_INVITATION_IDENTITY_COOKIE)?.value);
  if (pendingIdentity?.invitationId === invitationId) {
    const repository = productOperatorRepository();
    let detail = null;
    let problem: ProductOperatorInvitationProblem | null = null;
    try {
      const record = repository ? await repository.inspectForNihoIdentity(invitationId, prepared.token, pendingIdentity.nihoUserId) : null;
      if (record) detail = { productTitle: record.productTitle, sellerDisplayName: record.sellerDisplayName, assignmentLabel: record.assignmentLabel };
    } catch (error) {
      // The client renders the safe unavailable state without private product data; only which problem it was (an old link, or another account's) is passed on (#890).
      problem = error instanceof ProductOperatorInvitationUnusableError ? error.problem : null;
    }
    return <ProductOperatorInvitation emailLogin={config.hostAccountsEnabled} nihoLogin={config.hostNihoLoginEnabled} invitationId={invitationId} prepared loginHref={null} detail={detail} accountName="NIHO アカウント" problem={problem} switchHref={switchHref} />;
  }
  const session = await readHostSession();
  if (!session) return <ProductOperatorInvitation emailLogin={config.hostAccountsEnabled} nihoLogin={config.hostNihoLoginEnabled} invitationId={invitationId} prepared loginHref={hostInvitationLoginPath(invitationId)} detail={null} />;
  const identity = await loadHostProviders();
  if (identity.status !== "ok") return <ProductOperatorInvitation emailLogin={config.hostAccountsEnabled} nihoLogin={config.hostNihoLoginEnabled} invitationId={invitationId} prepared loginHref={identity.status === "refresh" || identity.status === "rejected" || identity.status === "signed-out" ? hostInvitationLoginPath(invitationId) : null} detail={null} problem="unavailable" />;
  const actorId = identity.actorId;
  if (!actorId) return <ProductOperatorInvitation emailLogin={config.hostAccountsEnabled} nihoLogin={config.hostNihoLoginEnabled} invitationId={invitationId} prepared loginHref={null} detail={null} accountName={session.displayName} problem="unavailable" />;
  const repository = productOperatorRepository();
  let detail = null;
  let problem: InvitationProblem | null = repository ? null : "unavailable";
  try {
    const record = repository ? await repository.inspectForIdentity(invitationId, prepared.token, actorId) : null;
    if (record) detail = { productTitle: record.productTitle, sellerDisplayName: record.sellerDisplayName, assignmentLabel: record.assignmentLabel };
  } catch (error) {
    problem = error instanceof ProductOperatorInvitationUnusableError ? error.problem : "unavailable";
  }
  return <ProductOperatorInvitation emailLogin={config.hostAccountsEnabled} nihoLogin={config.hostNihoLoginEnabled} invitationId={invitationId} prepared loginHref={null} detail={detail} accountName={session.displayName} problem={problem} switchHref={switchHref} />;
}
