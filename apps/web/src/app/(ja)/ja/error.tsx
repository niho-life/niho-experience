"use client";
import { ErrorState } from "@/components/States";

/** 日本語の一時的な失敗は、英語と同じ部品で言う（もう一度・ヘルプ・支払い済みの人への一言）。未公開の言い方は、本当に未公開のときだけ（レイアウト）。 */
export default function JapaneseError({ reset }: { error: Error; reset: () => void }) {
  return <ErrorState onRetry={reset} />;
}
