import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { HostExperienceEditor } from "@/components/host/HostExperienceEditor";
import { HostLiveExperienceEditor } from "@/components/host/HostLiveExperienceEditor";
import { HostPublicationWorkspace } from "@/components/host/HostPublicationWorkspace";
import { HostIcon } from "@/components/host/HostIcon";
import { HostRegisterPrompt } from "@/components/host/HostRegisterPrompt";
import { HostSubHeader } from "@/components/host/HostSubHeader";
import { HOST_SURFACE } from "@/components/host/host-ui";
import { HostPageBody } from "@/components/host/ui";
import { hostPageContext, loadHostExperienceEditor } from "@/host/data";
import { experiencePath } from "@/host/home";
import { config } from "@/lib/config";
import { screenProviderId } from "@/lib/host/api-path";
import { HOST_EXPERIENCES_PATH, HOST_SETTINGS_PATH, hostPayoutSettingsPath } from "@/lib/host/routes";
import { providerPagesEnabled } from "@/lib/host/provider-pages-server";
import { withShownHost } from "@/host/shown-host";

export const metadata: Metadata = { title: "体験の編集" };

type SearchParams = Record<string, string | string[] | undefined>;

/** http mode until the provider API can read and save pages (#87): the way back and nothing that pretends to work. */
function EditorUnavailable({ backHref, pageNotice }: { backHref: string; pageNotice?: string }) {
  return (
    <>
      <HostSubHeader backHref={backHref} backLabel="体験" title="体験の編集" />
      <HostPageBody>
        {pageNotice ? <p role="alert" className="mb-4 rounded-2xl bg-warn-pale px-4 py-3 text-warn">{pageNotice}</p> : null}
        <div className="mb-3.5 flex items-center gap-3 md:mb-[18px]">
          <Link href={backHref} aria-label="体験へ戻る" className="grid size-10 shrink-0 place-items-center rounded-full bg-sand hover:bg-line max-md:hidden">
            <HostIcon name="chevronLeft" className="size-[18px]" />
          </Link>
          <h1 className="font-sans text-title    ">体験の編集</h1>
        </div>
        <section className={`${HOST_SURFACE} px-5 py-8 md:px-6 md:py-10`}>
          <p className="text-body ">この画面は準備中です</p>
          <p className="mt-1 text-muted">体験ページの原稿・写真・商品の編集と掲載の申請は、NIHO との接続ができしだいここから行えるようになります。</p>
        </section>
      </HostPageBody>
    </>
  );
}

/** 体験の編集 (#89): the page, its photos and offers, and its one listing state. */
async function HostExperiencePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  if (config.experienceHostPublicationApiEnabled) {
    const context = await hostPageContext(query);
    const providerId = context ? screenProviderId(context) : null;
    const membersProviderId = !context?.providerNotFound && context?.provider?.memberRole === "OWNER" ? context.provider.id : undefined;
    const owner = context?.provider?.memberRole === "OWNER";
    // With Experience host accounts the OWNER consents in 設定 › 受取口座 (ADR 0003 slice 3), not on NIHO.
    return config.hostAccountsEnabled
      ? <HostPublicationWorkspace key={`${providerId ?? "none"}/${id}`} productId={id} providerId={providerId} owner={owner} membersProviderId={membersProviderId} paymentConsentHref={hostPayoutSettingsPath(null)} paymentConsentLabel="受取口座の同意へ" publicSiteOrigin={new URL(config.siteUrl).origin} embedEnabled={config.embedEnabled} hostName={context?.provider?.displayName} pageNotice={context?.providerNotFound ? "指定されたホストを開けませんでした。利用できる体験を表示しています。" : undefined} />
      : <HostPublicationWorkspace key={`${providerId ?? "none"}/${id}`} productId={id} providerId={providerId} owner={owner} membersProviderId={membersProviderId} paymentConsentHref={new URL("/connect/experience-payments", config.nihoWebOrigin).href} publicSiteOrigin={new URL(config.siteUrl).origin} embedEnabled={config.embedEnabled} hostName={context?.provider?.displayName} pageNotice={context?.providerNotFound ? "指定されたホストを開けませんでした。利用できる体験を表示しています。" : undefined} />;
  }
  const context = await hostPageContext(query);
  if (!context) return null;
  const { provider, providerNotFound } = context;
  if (!provider) return <HostRegisterPrompt title="体験" providerNotFound={providerNotFound} />;
  const backHref = HOST_EXPERIENCES_PATH;
  const settingsHref = HOST_SETTINGS_PATH;
  if (providerPagesEnabled()) {
    return <HostLiveExperienceEditor key={`${provider.id}/${id}`} providerId={provider.id} pageId={id} backHref={backHref} role={provider.memberRole} reviewStatus={provider.reviewStatus ?? null} settingsHref={settingsHref} siteUrl={config.siteUrl} pageNotice={providerNotFound ? "指定されたホストを開けませんでした。利用できる体験を表示しています。" : undefined} />;
  }
  const { editor, host, today, publication } = await loadHostExperienceEditor(provider, id);
  if (editor.status === "missing") notFound();
  const pageNotice = providerNotFound ? "指定されたホストを開けませんでした。利用できる体験を表示しています。" : undefined;
  if (editor.status === "unavailable") return <EditorUnavailable backHref={backHref} pageNotice={pageNotice} />;

  return (
    // Keyed by provider and experience: opening another one starts from its own page.
    <HostExperienceEditor
      key={`${provider.id}/${editor.experience.id}`}
      experience={editor.experience}
      providerId={provider.id}
      host={host}
      today={today}
      publication={publication}
      siteUrl={config.siteUrl}
      backHref={backHref}
      settingsHref={settingsHref}
      embedHref={config.embedEnabled ? `${experiencePath(editor.experience.id)}/embed` : null}
      pageNotice={pageNotice}
    />
  );
}

// The frame takes its host from the page it is around (#964).
export default withShownHost(HostExperiencePage);
