"use client";

import Link from "next/link";
import { useMemo, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { HostHeader } from "@/components/host/HostHeader";
import { HostIcon } from "@/components/host/HostIcon";
import type { HostConsoleChoice } from "@/lib/host/providers";
import { HOST_MENU_PATH, withProvider } from "@/lib/host/routes";
import type { WriteGuide, WriteProviderChoice, WriteWriterStatus } from "@/lib/write/client-types";
import { leavesThisTab } from "./write-navigation";

export interface WriteChromeProps {
  readonly account: { readonly displayName: string; readonly iconUrl: string | null; readonly fallbackIconUrl?: string | null };
  readonly providers: readonly WriteProviderChoice[];
  readonly nihoAppUrl: string;
  readonly writerStatus?: WriteWriterStatus;
  /** The server says レビュー is not ready (準備中): the header menu does not offer it. */
  readonly reviewsUnavailable?: boolean;
}

/**
 * 記事の枠（#845）：PC は `/host` と同じ上部ヘッダー（72px、`--host-top`）、スマホは「‹ メニュー」の1行（ホストの画面へ戻る）。
 * 編集中は `onNavigate` が、ヘッダー・メニュー・ログアウト・スマホの戻る帯のクリックを先に受けて、未保存なら確認を出す（`leavesThisTab` が対象を決める）。
 */
export function WriteWorkspace({ chrome, current, onNavigate, writePath = "/write", children }: {
  readonly chrome: WriteChromeProps;
  /** The article being edited: its host is the one the header shows (the URL has no `?providerId=`). */
  readonly current?: WriteGuide;
  readonly onNavigate?: (event: ReactMouseEvent<HTMLElement>) => void;
  readonly writePath?: string;
  readonly children: ReactNode;
}) {
  const providers = useMemo<readonly HostConsoleChoice[]>(
    () => chrome.providers.map((provider) => ({ ...provider, kind: "MEMBER" as const, memberRole: "OWNER" as const })),
    [chrome.providers],
  );
  const providerId = current?.subject.kind === "PROVIDER" ? current.subject.providerId : undefined;
  const capture = onNavigate ? (event: ReactMouseEvent<HTMLElement>) => { if (leavesThisTab(event)) onNavigate(event); } : undefined;
  return (
    <div className="write-workspace text-body [--host-top:0px] md:[--host-top:72px]">
      <HostHeader
        account={chrome.account}
        providers={providers}
        nihoAppUrl={chrome.nihoAppUrl}
        writePath={writePath}
        articleOnly={providers.length === 0}
        reviewsUnavailable={chrome.reviewsUnavailable ?? false}
        {...(providerId ? { providerIdOverride: providerId } : {})}
        {...(capture ? { onClickCapture: capture } : {})}
      />
      <nav aria-label="ホストの画面へ戻る" onClickCapture={capture} className="border-b border-line md:hidden">
        <Link href={withProvider(HOST_MENU_PATH, providerId)} className="text-nav flex min-h-14 items-center gap-1 px-3 text-ink hover:bg-sand">
          <HostIcon name="chevronLeft" outline className="size-[22px]" />
          <span>メニュー</span>
        </Link>
      </nav>
      <div className="write-workspace-main">{children}</div>
    </div>
  );
}
