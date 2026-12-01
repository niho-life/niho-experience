# NIHOサポート 15% の実装メモと環境別の起動条件（#507・#712）

仕様の正本は [体験ごとの販売プランと精算](experience-sales-plans.md)。ここは実装の置き場所、環境ごとの起動条件、stg で確かめる手順を書く。正式な文言と同意版は[予約・販売・委託条件](experience-sales-terms.md)。stg の受入は #746、正式な表示・同意版と本番設定の照合は #712 を参照する。以前の完全代行 20%・代理受領 15%・Direct 15% の動作と DB の履歴は変えない。本番で起動できるコード境界を用意したことは、本番の設定を有効にしたことを意味しない。

## 判定：旧プランと取り違えない

- 販売プランの版の `plan` に **`NIHO_SUPPORT_15`** を足した（`SUPPORTED_15` を使い回さない）。`charge_mode=PLATFORM`・`fee_basis_points=1500`・販売者は NIHO（`seller_party` は plan から計算する生成列で、`MANAGED_20` と `NIHO_SUPPORT_15` が `NIHO`）。`activated_by_admin_niho_user_id`・`pilot_approved`・`payout_delay_days`・`receiving_agent_name`・`payment_due_*` は持てず、販売者の参照は `agt_…` にできない（0101 の CHECK）。体験ごとの受付方法を販売プランの版に保存する。承認制では事務局の承認後に決済する（#712）。
- `salesKindOf` は `NIHO_SUPPORT_15` ＋ `sellerParty=NIHO` ＋ 1500 ＋ PLATFORM がそろうときだけ `NIHO_SUPPORT_15`。どれかが欠けた snapshot は `null`（拒む）。SQL は `nihoSupportPlanSql`（版）と `nihoSupportSnapshotSql`（予約の snapshot）。
- 予約の `sellerSnapshot` と `pricingSnapshot.platformFee.salesPlan` に同じ値が固定される。後から商品のプランが変わっても、その予約の扱いは snapshot に従う。

## 設定と flag

`EXPERIENCE_NIHO_SUPPORT_SALES_ENABLED`（既定 OFF）。ON にする環境は次を**すべて**渡す。値は 20% の `EXPERIENCE_MANAGED_*` からも代理受領の設定からも補わない。

| 設定 | 意味 |
| --- | --- |
| `EXPERIENCE_NIHO_SUPPORT_AGREEMENT_VERSION` | ホストの OWNER が同意する版（販売プランの版に固定される） |
| `EXPERIENCE_NIHO_SUPPORT_SELLER_NAME` | 販売事業者の正式名（Checkout・確認メール・申込の確認に出る） |
| `EXPERIENCE_NIHO_SUPPORT_SELLER_PAGE_URL` | その特商法のページ（https） |
| `EXPERIENCE_NIHO_SUPPORT_SELLER_REF` | 販売者の参照（`agt_` で始まらない） |
| `EXPERIENCE_NIHO_SUPPORT_PLATFORM_ACCOUNT_ID` | プラットフォームの口座。`EXPERIENCE_MANAGED_PLATFORM_ACCOUNT_ID`（プラットフォームの Webhook が見る口座）と同じでなければ起動しない |

- stg は正規origin `https://travel-stg.niho.life` とStripeのtest key、本番は正規origin `https://travel.niho.life` とlive keyの組み合わせだけを許す。別origin、modeの取り違え、設定欠落は起動時に拒み、鍵値はエラーへ出さない。
- 本番はさらに、同意版 `host-niho-support-2026-11-30-v1`、販売法人名 `パナソニックホールディングス株式会社`、販売者ページ `https://travel.niho.life/seller/niho-support` の完全一致を要求する。版の正本は `apps/web/src/lib/sales-terms.ts`、文面の正本は `docs/experience-sales-terms.md`。
- ON の間、置き換える旧プランは**新しい予約・選択が止まる**：20% の新しい商品の作成、代理受領を選ぶ route、旧 sales-plan route、旧承認支払いリンク、旧プランの公開日時選択・新規予約・HOLD の再送。既にある予約の決済・返金・精算・DB の履歴は触らない。独立 10% はそのまま。OFF なら何も変わらない。
- Community Dinner（#712）は旧 Direct 10% の販売者・Stripe口座・予約同意版 `2026-10-01` を引き続き使う。本番では `PROD_LEGACY_DIRECT_PRODUCT_HASH` に既存掲載の `JSON.stringify([providerId, productId])` のUTF-8文字列をSHA-256にした小文字の16進ダイジェストを指定してから新プランを開く。予約受付中で、販売プランの版が付いていない Direct 10% の指定商品に限る。実値はGitに書かない。
- 正式名義・同意版は設定から読み、本番起動時にも正本と照合する。ホストの画面は担当範囲（仕様の表）と設定の販売者名・同意の版だけを出す。

## 選ぶ・公開・受付

- `POST /host/api/products/{productId}/niho-support-sales?providerId=`（OWNER・直近 30 分のログイン・同一 origin。JSON は `commandId`・`expectedStateVersion`・`agreementVersion`・`accepted`）。販売者プロフィール・Stripe の販売用アカウント・特商法の NATIVE 表示を**要らない**。商品の販売者列は NIHO（設定）になる。store は `ProviderNihoSupportSales.choose`（`niho-support-sales.ts`）。
- プランの無い商品はそのまま選ぶ。既存プランからは、先に予約受付を明示的に止め、`beginOwnerSwitch` → 旧 Checkout の失効／決済済み照合 → `finalizeSwitch` で切り替える。NIHOサポート 15% ↔ 独立 10%、旧 `MANAGED_20`／`SUPPORTED_15` の Direct・代理受領 → 新2プランを同じ transition 台帳で扱う。結果不明は `UNKNOWN` のまま受付停止を保ち、同じ command で再照合する。切替後の受付再開は別操作で、URL・原稿・開催枠・在庫は維持する。販売プランの版を持たない旧 Direct は、受付停止と旧仮押さえの解消を確認してから選び直せる。
- 受付：`blockers` の `NIHO_SUPPORT` 分岐。fee settings・support consent・ホストの readiness・受取口座は見ない。版の有効、商品の販売者列と版の一致、版の同意の版が設定と同じこと（`NIHO_SUPPORT_CONSENT_REQUIRED`）、設定の販売者が版と同じこと、プラットフォームの口座の確認が 5 分以内（`CONNECT_NOT_READY`）を見る。確認（`nihoSupportCheck`）が無ければ開かない（flag が OFF の build も同じ）。
- OWNER は体験ごとに即時確定か承認制を選ぶ。既存体験の初期値には現在の受付方法を、新しい体験には即時確定を使う。受付方法の変更も、受付停止と旧Checkoutの照合を経て新しい販売プランの版になる。承認制の申込は支払いなしで席を仮押さえし、事務局の「予約」から承認した後に支払いリンクを送る。[承認後決済の処理](guest-booking.md#事務局が承認する予約)
- Checkout は既存の `createPlatformCheckout`（署名済み Webhook・返金・異議申立ては既存のプラットフォームの経路）。`transfer_group` は付けない。新規予約の Checkout には、確定した販売者名と事務局窓口を表示する（#743）。
- stg の sandbox 口座が `charges_enabled=false` でも、同じ設定済みplatform口座・Stripe test key・`details_submitted=true`・JP/JPYがそろう NIHOサポートだけは公開 readiness と Checkout の共通判定で通す。旧platformプラン、Direct、live key は通常どおり拒む。

## 顧客対応（3）

- migration 0102：`guest_question_threads.handler`（`HOST`／`OFFICE`）。**スレッドの作成時に固定**し、変更は trigger が拒む。予約前の質問は、そのときの商品のプランがこのプランなら `OFFICE`。予約のメッセージは予約の snapshot で決める（予約後にプランが変わっても動かない）。
- `OFFICE` のスレッドは、ホストの一覧・件数・読む・既読・返信（`reply`／`replyToBooking`／`findBookingThread`）から出ない（見つからない）。ホストへの push・メールも積まない。ホストは予約の実施に必要な情報（新規予約の通知など）は今まで通り受ける。
- ホストの取消（`cancelAsHost`）と回の中止（`cancelSessionAsHost`）は、サポートの予約があると `NOT_CANCELLABLE`（何も取り消さず、席も閉じない）。取消・返金は事務局（`cancelAsSupport`・申込の処理・返金の再送）。事務局の対応の履歴は既存の `experience_support_*`。
- 事務局の受信箱：`GET /admin/api/site-bookings/office-messages`（待っているスレッド）・`?threadId=`（1 件）、`POST`（予約前の質問への返信）。予約のスレッドへの返信は今までの `CONTACT_GUEST`。0102 は、事務局の SUPPORT メッセージを予約のスレッドに加えて `OFFICE` のスレッドにも許す。
- 管理画面の「予約」では、確定済みのサポート予約を、同じ体験の空き日に人数・料金を保ったまま変更できる。新旧の枠、旅行者への案内、事務局の操作履歴を同じ変更に記録する。検証は予約時の販売プランと有効な事務局の権限に従う（#742）。
- サポート予約のホストには実施情報と事務局への案内を表示する。ホストの顧客向けメッセージ・日付変更・取消操作はAPIでも制限する。独立販売10%の日時変更はホストのOWNERが行い、通常の取消条件を過ぎた相談は予約メッセージでホストが受ける。旅行者向けの事務局・ホストへの案内は日英で同じ構成。

## 月次の報酬（#744・#745）

- 規則（`support-monthly.ts`、DB なし）：実施日（JST の `localDate`）の月、翌月 15 日（暦の 15 日。休業日の前倒しは支払実行時に扱う）、予約ごとに `confirmed = 決済 − 成功した返金 − 負けた異議申立て`、NIHO は 15% の円未満切り捨て、残りがホスト。返金と異議申立ての合計が決済を超えれば不一致（二重控除しない）。例外（受取口座なし・未確認、開催終了前、決済の確認中、返金の処理中・失敗、異議申立て中、額の不一致、決済が無い）が 1 件でもあれば、その月は丸ごと保留。月末をまたぐ開催回も予約snapshotの `endUtc` までは保留し、月だけ閉じている間に明細を固定しない。支払額が0円の月は受取口座を要求しない。
- migration 0103：`experience_support_payout_statements`（ホスト × 月、不変になる）・`..._lines`（予約ごと、予約は 1 回だけ）・`..._commands`（1 ホスト 1 月に 1 つ、不変、READY で額が一致するときだけ作れる）・`..._transfers`（Transfer の状態。`PAYOUT` の列は銀行側の事実で別。`PAID` と着金日時がそろって初めて入金済み）。
- migration 0104：月末をまたいでまだ終了していない開催回を、月次明細の要確認理由に追加する。
- store：`SupportPayoutStatements`（`calculate`・`get`・`listForHost`・`listProvidersForMonth`・`createSendCommand`・`beginSend`・`recordTransfer`・`recordPayoutObservation`・`confirmPayoutArrival`）。月次対象providerは実際のNIHO_SUPPORT_15予約をkey cursorで100件以下ずつ読む。GETは未計算の月を作らず、Adminの明示POSTだけが1ホスト・1月を再計算する。`beginSend` は PENDING → SUBMITTING を 1 回だけ（同時の 2 つの送金者のうち 1 つ）。結果不明は再送せず照合する。コマンド後の返金は `drift` として報告し、自動で相殺しない。
- #744 の画面：Host OWNERは既存の「売上」で自providerの月・予約明細・15日期日・NIHO 15%・ホスト報酬を見る。Adminは「予約」から月次一覧へ進み、終了済み月を要確認で絞り、明示的にホスト単位で再計算する。金額はJPYと明記し、Stripe Transferと銀行入金を別の状態で表示する。受取口座なしは期限切れにせず手動対応し、確定後の遅い返金・異議申立ても後月へ自動相殺しない。未確認の税控除はしない。
- ホストごとに1件のJPY Transferを利用可能残高から実行し、受取専用Expressの銀行Payoutに結び付ける。サポートを選んだ事業者の新しい受取専用口座は、Stripe側を手動入金にし、NIHOの月次ジョブが銀行Payoutを作る。以前の代理受領用の口座は別の手順で扱う。
- 0105 は、Stripeへの送金が発生しなかったと確かめられた場合に同じコマンドで次の実行を許可する。結果不明なら `transfer_group` で照合する。0106 は銀行PayoutのIDと状態、Stripeの照会結果、事務局による着金確認を記録する。Stripeの `paid` の後で失敗に変わった場合は、明細に要確認と出す。
- 翌月15日を支払期日とする。土日・祝日・銀行の年末年始休業に当たる場合は直前の銀行営業日を着金目標とする。目標の4銀行営業日前から銀行Payoutを開始し、さらに1営業日前からTransferを準備する。祝日データが未公表の年と、受取先不備・残高不足・送金結果不明は事務局で確認する。 [内閣府の祝日一覧](https://www8.cao.go.jp/chosei/shukujitsu/gaiyou.html) · [銀行法施行令](https://laws.e-gov.go.jp/law/357CO0000000040) · [Stripeの入金処理時間](https://docs.stripe.com/payouts)
- 事務局は「月次報酬」でTransfer・銀行Payoutと期日を確認し、銀行側で確認した着金日と照合記録の参照番号を保存する。Stripeのテスト環境で着金操作を検証するときは、合成の照合記録を使う。

### 環境別の月次実行

- migration 0104〜0106 を先に適用する。月次送金は販売と別のスイッチ（stg は `STG_NIHO_SUPPORT_PAYOUT_JOB_ENABLED=true`、本番は `PROD_NIHO_SUPPORT_PAYOUT_JOB_ENABLED=true`）で、NIHOサポート販売と受取口座登録が有効な同じ環境でだけ起動できる。
- Cloud Schedulerから `POST /internal/experience-support-payouts/v1/run` を呼ぶ。Experienceジョブ用サービスアカウントをactorとし、正規originとこの固定pathを連結した完全なURLをOIDC audienceに指定する。actorまたはaudienceの欠落・不一致は拒む。日次実行で前月開催分を処理し、前月より前に始めた送金も照会し、Transferが済んで銀行Payoutが未開始ならその処理を続ける。
- サポート用の受取口座作成、Transferの作成・照合、銀行Payoutは、アプリが正規originから確定した `test` / `live` modeを明示してpayments層へ渡す。mode未指定の一般呼び出しは従来どおりtest限定で、鍵prefixだけではlive SDKを起動しない。
- 受入では合成ホストの受取専用Express、テスト決済とテスト残高を用意する。月次Transferの資金だけを確認できる日本円残高から銀行Payoutを作成する。残高不足や別の入金が混ざる場合は事務局が照合する。
- 停止は当該Cloud Schedulerジョブの停止またはスイッチのOFFで行う。再開時は、前回のDBとStripeの照会結果を読み、結果不明と支払確定後の差異を確認する。再実行では同じ月次コマンドとStripeの既存記録を使う。本番で実際に有効化する判断と配備は、このコード差分とは別に行う。

## stg の手順

1. コードより先に migration を stg に適用する（基本となる `0101`〜`0106` と承認制の `0109`、承認から24時間の支払い期限の `0111`）。`0103` の grants は `scripts/gcp/experience-db-grants.mjs`。 `0101` は列を作り直すので `seller_party` を読むコードの前に適用する。
2. stg の変数（`STG_NIHO_SUPPORT_SALES_ENABLED=true` と上の 5 つの設定）を足し、deploy。合成販売者の案内先は `https://travel-stg.niho.life/stg-seller/niho-support`。`MANAGED_SALES_WEBHOOKS_ENABLED`・ホストの公開 API・ホストアカウントが ON の stg でだけ起動する。
3. 合成のホスト（Stripe の販売用アカウントなし）で、体験を作り、料金・予約で「NIHOサポート 15%」に同意して選び、ページと予約の受付を始める。別の体験で、独立 10%（自分の Stripe をつなぐ）も選ぶ。受付を止めて両方向へ切り替え、旧 Checkout の照合後も受付が停止したままで、明示的な再開後だけ新条件の予約が作られることを確認する。
4. 旅行者として `/` と `/ja/` で、販売者（合成事業者）と窓口を確認し、サポートの体験を Stripe の test mode で購入する（テストカード）。確認メールの販売者・Webhook で CONFIRMED になること。独立 10% の体験は本人の口座の Direct charge のままであること。
5. 質問・予約後のメッセージを送り、ホストの一覧に出ず push も来ず、`GET /admin/api/site-bookings/office-messages` に出ること。ホストの取消が拒まれ、事務局の取消（部分返金）がプラットフォームの決済へ返ること。
6. 月が閉じたあと、Adminの月次報酬で対象providerを読み、明示的に再計算する。Hostの「売上」とAdminの両方で、予約ごとの明細・15% の切り捨て・JPY・15日期日、Transferと銀行入金の分離を確かめる。月末をまたぐ開催回は `endUtc` まで「開催終了を待っています」となり、statementを確定できないことも確認する。

DB のテスト（`TEST_DATABASE_URL` が要る）は、`packages/experience-store/test/niho-support-sales.integration.test.ts`・`niho-support-routing.integration.test.ts`・`support-payout-statements.integration.test.ts`。
