import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { HostEntranceHeader } from "@/components/host/HostEntrance";
import { HOST_HEADING } from "@/components/host/host-ui";
import { config } from "@/lib/config";
import { HOST_TERMS_SECTIONS, hostTermsRevisedLabel } from "@/lib/host/host-terms";
import { requireHostConsole } from "@/lib/host/server";
import { privacyPath } from "@/lib/privacy-link";

export const metadata: Metadata = { title: "ホスト規約", robots: { index: false, follow: false } };

/**
 * ホスト規約 (Epic #700, #708): what a person agrees to when they register as a host by themselves. A 404 without
 * EXPERIENCE_HOST_SELF_REGISTRATION_ENABLED.
 */
export default function HostTermsPage() {
  requireHostConsole();
  if (!config.hostSelfRegistrationEnabled) notFound();
  return (
    <>
      <HostEntranceHeader />
      <main id="main" className="mx-auto w-full max-w-xl px-4 py-10 sm:py-14">
        <h1 className={["text-title", (`${HOST_HEADING} `)].filter(Boolean).join(" ")}>ホスト規約</h1>
        {/* 版の文字列は見せず、改定日で言う（#890 10）。 */}
        {hostTermsRevisedLabel() ? <p className="mt-2 text-body text-muted">{hostTermsRevisedLabel()} 改定</p> : null}
        <div className="mt-8 grid gap-8">
          {HOST_TERMS_SECTIONS.map((section, index) => (
            <section key={section.id} aria-labelledby={`terms-${section.id}`}>
              <h2 id={`terms-${section.id}`} className={["text-section", (`${HOST_HEADING} `)].filter(Boolean).join(" ")}>{index + 1}. {section.title}</h2>
              <ul className="mt-2 grid list-disc gap-2 pl-5 text-ink">
                {section.points.map((point) => <li key={point}>{point}</li>)}
              </ul>
            </section>
          ))}
        </div>
        <p className="mt-10 text-body text-muted">
          {/* A plain link: the traveler site has its own root layout. The host screens are Japanese, so it is the Japanese notice. */}
          <a href={privacyPath("ja")} className="text-action  underline underline-offset-4">プライバシーポリシー</a>
        </p>
      </main>
    </>
  );
}
