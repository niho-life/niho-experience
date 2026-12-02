# プライバシーのページ（`/privacy`・`/ja/privacy`）

Issue #892（Epic #883）。英語と日本語は**同じ部品**（`apps/web/src/components/PrivacyNotice.tsx`）で、節と順番は同じ、文は各言語の読者向けに書く（#658）。URL は変えない：英語 `/privacy`、日本語 `/ja/privacy`（言語の組。`SITE_OWNED_PAIRS`、hreflang・sitemap・言語ボタン・canonical は About と同じ扱い）。

このページは**コードがすることだけ**を書く。コードを変えたら、この文書の表と該当の節を同じ PR で直す（予約の保存期間を変えるときの順番は [guest-booking.md](guest-booking.md) の最後）。

## 構成

| 場所 | 内容 |
| --- | --- |
| `components/PrivacyNotice.tsx` | 見出し・リード・目次（ページ内リンク）・節の並べ |
| `components/privacy/traveler-sections.tsx` | 旅行者の節（集めるもの〜アクセスの計測）と、最後の「質問・請求の窓口」 |
| `components/privacy/host-sections.tsx` | ホストの登録情報の節と、記事を書く方の節 |
| `components/privacy/parts.tsx` | 設定の型（`PrivacySettings`）と部品 |
| `lib/privacy-notice-settings.ts` | 設定（`config`）から、どの機能の節を出すかを決める。`/privacy` と `/ja/privacy` が同じものを読む |
| `lib/privacy-link.ts` | `PRIVACY_PATH`・`JAPANESE_PRIVACY_PATH`・`privacyPath(locale)`。プライバシーへのリンクは、すべてここを通す |

## 機能ごとの出し分け（設定が ON のときだけ書く）

| 節・段落 | 設定 |
| --- | --- |
| 問い合わせを送るとき／保存期間の問い合わせの行 | `groupInquiryEnabled` |
| レビューを書くとき／メールの種類の「レビューのお願い」／Anthropic のレビュー翻訳／保存期間の行 | `reviewWritingEnabled()`（http mode・`guestReviewsEnabled`・`hostAttendanceEnabled`） |
| アカウントでログインしたとき／クッキーの1文／保存期間の行 | `travelerAccountsEnabled` |
| 「このサイトで紹介している人にメッセージを送るとき」 | `personMessagesEnabled` かつ `japaneseSiteEnabled` かつ `peoplePagesEnabled` |
| 2つの販売プランの文（NIHO サポート／独立販売） | `nihoSupportSalesEnabled` |
| アクセスの計測（NIHO Travel の自前の計測、日英とも同じ） | `travelerMetricsEnabled`（`EXPERIENCE_TRAVELER_METRICS_ENABLED`、#945） |
| アクセスの計測（Google アナリティクスの段落） | GA4 の測定 ID（NIHO の公開設定）が返るとき。どちらかが ON なら節を出す |
| ホストの節 | `hostConsoleEnabled`。登録の行は `hostSelfRegistrationEnabled`、メンバーは `hostTeamInvitationsEnabled`、カレンダーは `resourceGoogleEnabled`・`googleBusySyncEnabled`・`googleBookingEventsEnabled` のどれか、通知・プッシュは `hostNotificationSettingsEnabled`、英語の案（Anthropic）は `translationEnabled` |
| 記事を書く方の節 | ホストの節が出ていて、`hostArticleLinksEnabled` か `nihoWriterEnabled` |
| ホストの「保存する期間」の閉じる・消すの段落、「お問い合わせ」の「やめたいとき」の1文、記事を書く方の「アカウントを消すと」 | `hostAccountsEnabled` かつ http mode（`leaving`。閉じる・消すがホストの画面でできるとき）。OFF のときは窓口への連絡の文 |

## 事実の根拠（変えるときはここから）

| 書いてあること | 根拠 |
| --- | --- |
| 予約者の情報を体験の1年後（取消は取消の1年後）に消す。予約前の質問は最後のメッセージの1年後。パートナー（OTA）の予約者は体験の1年後 | `lib/experience-jobs/drain.ts` の `retentionDays: 365`、[guest-booking.md](guest-booking.md) の「保存期間」。**2年への変更（オーナー決定 2026-11-28）はコードがまだ1年のため書かない** |
| 広告などの目印は4つ（utm_source・medium・campaign・content）。「トラッキングしない」（DNT。#945 から GPC も）のときは保存しない | `lib/booking-attribution.ts`、`AttributionCapture`。共有リンクの印（`?l=`、#945）も、この4つと同じ形（share / share_link / 印）で残す（キーは増やさない） |
| 電話番号は任意 | `BookingForm.tsx`（#904）。パートナーの予約は電話番号も受け取る |
| 問い合わせの入り口・体験とホストの名前・目印3つ・確認メールが事務局にも届く | [group-inquiry.md](group-inquiry.md) |
| 問い合わせは「完了」の1年後に消す。事務局が月に1回、手で確かめて消す。本人の依頼にはすぐ手で消す | [group-inquiry.md](group-inquiry.md) の「保持・削除の方針」（オーナー確認済み 2026-11-13） |
| Stripe に渡すのはメールアドレス・体験名・金額・予約番号（お名前は渡さない）。お支払いはホストの Stripe アカウント | [guest-booking.md](guest-booking.md) |
| Anthropic に渡すのは英語のメッセージの文章（と、ホストの返信、ホストが頼んだときのレビュー）だけ | [guest-questions.md](guest-questions.md)、[guest-reviews.md](guest-reviews.md) |
| 日本語のページ（`/ja`）は Google アナリティクスも Umami も読み込まない | `app/(ja)/ja/layout.tsx`（`AnalyticsSetup`・`ExperienceGa4Analytics` が無い）。英語は `app/(site)/layout.tsx` |
| 自前の計測：数えるできごと・流入は種類だけ・クッキーなし・IP・URL・検索語・名前やメールを残さない・タブの中だけの印（sessionStorage）でその日のうちに人数・IP はその場で速すぎる送信の判定にだけ使う・DNT／GPC で数えない・2日以内に日ごとの数にして消す・日ごとの数は2年・ホストは自分の体験の数だけ・予約のあとのページと会員・ホスト・管理のページでは数えない | [host-analytics.md](host-analytics.md)、`lib/traveler-metrics/*`、`components/TravelerMetrics.tsx`、`packages/experience-store/src/traveler-metrics.ts`（migration 0115。一覧の日付の絞り込み `date_search` は 0118、#965）。2年は日ごとの数（人の情報を持たない）だけ |
| 予約ページのクッキー（HttpOnly、体験の30日後まで） | [guest-booking.md](guest-booking.md) の「予約ページ」 |
| 地図は Mapbox、動画は YouTube（`youtube-nocookie.com`、再生ボタンを押したときだけ） | `components/MapboxLocationMap.tsx`、`components/YouTubeVideo.tsx` |
| Cloudflare を通し、Google Cloud で動く（写真は Google Cloud Storage） | `lib/experience/checkout-ip-limit.ts` の注記、`lib/experience/public-media-storage.ts` |
| レビューは送ると同時に公開。本人の編集・削除は無い。自動では消えない | [guest-reviews.md](guest-reviews.md) |
| 旅行者のアカウントは NIHO の識別番号だけ。ログインの記録は14日使わなければ・最長30日で切れる | `packages/experience-store/src/traveler-accounts.ts` |
| ホストの情報（登録・NIHO アカウント・受取口座・通知・メンバー・カレンダー） | [adr/0003-experience-independence.md](adr/0003-experience-independence.md)、[adr/0004-niho-account-login.md](adr/0004-niho-account-login.md) |
| ホストの登録情報は、ホストを閉じるか、アカウントを消すまで保存する。閉じると公開から外すもの・消すもの（メンバーのプロフィールの名前と紹介は、本人がアカウントを消すときに消す）、消すと消すもの（NIHO の結び付けは外し、識別番号は外した結び付けと監査に残る）、残すもの（掲載名・同意の記録を含め少なくとも7年。そのときの名前・連絡先が残るのは、販売者表示の写し・予約の記録の販売者名・記事の公開版・人あてのメッセージの宛名）、閉じたあとの返金・異議申立ては NIHO | [host-closure.md](host-closure.md)、[adr/0004-niho-account-login.md](adr/0004-niho-account-login.md) §12、`packages/experience-store/src/provider-closure.ts`（`close`）・`host-account-deletion.ts`（`delete`）。7年はオーナー了承（会計の記録の保存期間）。7年を過ぎたものを消す job は無いので「少なくとも」と書く。ほかに決まっているのは、ログインの記録（14日・最長30日）・メールの確認の依頼（使って24時間）・メンバーの招待・プッシュの宛先 |
| 記事の著者の名前・肩書き・紹介は公開。書き手の招待のメールアドレスは NIHO に渡し、ここでは保存しない。アカウントを消すと、記事は止まり著者の欄が消え、公開版の記録は残る（決定 B） | `components/write/WriteEditor.tsx`、`lib/host/guide-link-api-server.ts`、`host-account-deletion.ts` |

## 事業者と窓口（オーナー決定 2026-12-02）

ページの最後の「質問・請求の窓口」（`contactSection`、`components/privacy/traveler-sections.tsx`）に、日英とも同じ順で書く。

| 項目 | 日本語 | 英語 |
| --- | --- | --- |
| 個人情報を取り扱う事業者 | NIHO株式会社 | NIHO株式会社（英語の社名は作らない。英語のページでも `lang="ja"`） |
| 所在地 | 神奈川県鎌倉市御成町11-12 2F | 2F, 11-12 Onarimachi, Kamakura, Kanagawa, Japan |
| 責任者 | 高浜拓也 | Takuya Takahama |
| 窓口 | info@niho.life（`mailto:`。情報についての質問、訂正・削除・開示のお願い） | 同じ |

- 郵便番号は書かない。予約についての質問は、予約のメールへの返信と予約のヘルプも案内する（今までどおり）。
- 窓口のアドレスは `PRIVACY_CONTACT_EMAIL`（`components/privacy/parts.tsx`）1か所。レビュー・旅行者アカウント・ホスト・書き手の「ご連絡ください」は、すべてここ（`ContactMail`）を指す。ホスト画面の「NIHOに問い合わせ」（`HostContactLink`）は、ホストの節に残してある。

## 書かないこと

- 法律の条文、外国の制度、サーバーの所在地、「第三者提供」と「委託」の区別：オーナー決定（2026-12-02）で、外国の事業者に渡すこと（Stripe・Anthropic・Google・Mapbox など、アメリカ合衆国などの外国）だけを書く。
- 〔要確認〕などの印：公開する文に残さない（テストで見張る）。
- 決済開始の連続操作を抑えるための、IP アドレスの暗号化した値（`checkout-ip-limit.ts`）：保存先と期間を確かめられていないため、書いていない。
