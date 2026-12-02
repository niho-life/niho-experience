import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { HostEmbedCode } from "@/components/host/HostEmbedCode";
import { HostEmbedNotice, HostEmbedPage, HostEmbedWorkspace } from "@/components/host/HostEmbedWorkspace";
import { EMBED_NOT_PUBLISHED, embedIntro } from "@/host/embed-copy";
import { HostRegisterPrompt } from "@/components/host/HostRegisterPrompt";
import { hostPageContext, loadHostExperienceEditor } from "@/host/data";
import { experiencePath } from "@/host/home";
import { config } from "@/lib/config";
import { screenProviderId } from "@/lib/host/api-path";
import { withShownHost } from "@/host/shown-host";

export const metadata: Metadata = { title: "自分のサイトに貼る" };

type SearchParams = Record<string, string | string[] | undefined>;

/**
 * 自分のサイトに貼る (#638, docs/embed.md「ホストの画面」): the booking widget's code for one published experience. Whoever can
 * open the experience's editor can open this. Off (EXPERIENCE_EMBED_ENABLED) it does not exist.
 */
async function HostExperienceEmbedPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  if (!config.embedEnabled) notFound();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const siteOrigin = new URL(config.siteUrl).origin;
  if (config.experienceHostPublicationApiEnabled) {
    // As the editor (experiences/[id]/page.tsx): the client reads the product through the host API with the session.
    const context = await hostPageContext(query);
    if (!context) return null;
    const providerId = screenProviderId(context);
    return <HostEmbedWorkspace key={`${providerId ?? "none"}/${id}`} productId={id} providerId={providerId} siteOrigin={siteOrigin} backHref={`/host/experiences/${encodeURIComponent(id)}`} pageNotice={context.providerNotFound ? "指定されたホストを開けませんでした。利用できる体験を表示しています。" : undefined} />;
  }
  const context = await hostPageContext(query);
  if (!context) return null;
  const { provider, providerNotFound } = context;
  if (!provider) return <HostRegisterPrompt title="体験" providerNotFound={providerNotFound} />;
  const backHref = experiencePath(id);
  const { editor } = await loadHostExperienceEditor(provider, id);
  if (editor.status === "missing") notFound();
  if (editor.status === "unavailable") {
    return (
      <HostEmbedPage backHref={backHref} pageNotice={providerNotFound ? "指定されたホストを開けませんでした。利用できる体験を表示しています。" : undefined}>
        <HostEmbedNotice>
          <b className="text-label block  text-ink">この画面は準備中です</b>
          体験ページの原稿・写真・商品の編集と掲載の申請は、NIHO との接続ができしだいここから行えるようになります。
        </HostEmbedNotice>
      </HostEmbedPage>
    );
  }
  const { experience } = editor;
  return (
    <HostEmbedPage backHref={backHref} pageNotice={providerNotFound ? "指定されたホストを開けませんでした。利用できる体験を表示しています。" : undefined}>
      {experience.status !== "live"
        ? <HostEmbedNotice>{EMBED_NOT_PUBLISHED}</HostEmbedNotice>
        : <>
          <p className="text-muted">{embedIntro(experience.title)}</p>
          <HostEmbedCode siteOrigin={siteOrigin} slug={experience.slug} title={experience.title} />
        </>}
    </HostEmbedPage>
  );
}

// The frame takes its host from the page it is around (#964).
export default withShownHost(HostExperienceEmbedPage);
