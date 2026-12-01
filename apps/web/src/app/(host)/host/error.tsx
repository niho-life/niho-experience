"use client";

import { HostContactLink } from "@/components/host/HostContactLink";
import { hostButtonClass, HOST_HEADING } from "@/components/host/host-ui";

export default function HostError({ reset }: { error: Error; reset: () => void }) {
  return (
    <main id="main" className="mx-auto w-full max-w-xl px-4 py-16">
      <h1 className={["text-title", (`${HOST_HEADING} `)].filter(Boolean).join(" ")}>問題が発生しました</h1>
      <p role="alert" className="mt-3 text-muted">画面を表示できませんでした。もう一度お試しください。</p>
      {/* One next step, and someone to ask when it does not help (#890). */}
      <p className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-2">
        <button type="button" onClick={reset} className={hostButtonClass("primary")}>もう一度試す</button>
        <HostContactLink />
      </p>
    </main>
  );
}
