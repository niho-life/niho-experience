import "server-only";
import type { WriteChromeProps } from "@/components/write/WriteWorkspace";
import { hostReviewsUnavailable } from "@/host/reviews-availability";
import { config } from "@/lib/config";
import { translationAvailable } from "@/lib/translation/availability";
import type { WritePageAccess } from "@/lib/write/page-access";

/** 記事の画面のヘッダーに渡すもの（#845）。レビューが準備中なら、メニューにも出さない（/host と同じ）。 */
export function writeChrome(context: Extract<WritePageAccess, { readonly ok: true }>["context"]): WriteChromeProps {
  return {
    account: context.account,
    providers: context.ownerProviders,
    writerStatus: context.writerStatus,
    nihoAppUrl: config.nihoWebOrigin,
    reviewsUnavailable: hostReviewsUnavailable(),
    translationAvailable: translationAvailable(),
  };
}
