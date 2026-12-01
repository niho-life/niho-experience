# 旅行者の予約（Experience公開商品）

Experienceの公開商品は `packages/experience-store` が開催枠・予約・決済の正本を持つ。旧NIHO体験販売との商品ごとの切替は行わない。公開版が有効であることを、残席照会・Checkoutの両方で確認する。予約者の連絡先は体験の1年後に消す。NIHOの手数料はサポートOFF 10%・ON 15%（決済手数料込み）で、予約時の値をsnapshotする。

ホストのサイトに iframe で貼る予約ウィジェット（`/embed`）も、同じ残席照会と申込を使う。枠の中の流れ・ヘッダー・親ページへのメッセージは [ホストのサイトへの埋め込み](embed.md)。

**現在地**：Checkout・予約・返金・予約者メール・予約ページ・ホスト通知/予約画面はExperience Storeを使う。有効な公開版だけが新規予約対象。旧NIHO体験商品への移行・Checkout fallbackは廃止し、本人の商品作成と公開は[Host API契約](experience-publication-api.md)で進める。旅行者の連絡先は体験終了から1年後に消去する。

## 流れ

1. **同意する規約**：旅行者が同意する規約の版は `EXPERIENCE_BOOKING_CONSENT_VERSION`。checkout の `consent.agreedVersion` がこれと違えば 422 `CONSENT_OUTDATED`。画面はこの版を詳細の `booking.consentVersion` として受け取り、規約の文書（リンク）は NIHO の詳細の `legalDocuments` を出す。参加の条件（#110）の版は商品の販売条件（`conditions_version`）にあり、`conditionsConsent.version` と照らす。
2. **残席**：ブラウザが `GET /api/public/experiences/{slug}/availability`（任意で `?offerId=`）を読む。応答は NIHO の `PublicExperienceAvailabilityResponse` と同じ形で、日本時間の今日から 89 日後まで、要求ごとに数え、`no-store`。offer は商品の有効な繰り返し枠。ここで売っていない slug は本文なしの 404、形の誤った `offerId` は 400。
3. **申込**：ブラウザが `POST /api/public/experiences/{slug}/checkout` へ NIHO の `PublicExperienceCheckoutRequest` と、journey の `guestPhone`・`conditionsConsent` を送る（このサイトのページからだけ。`guestLanguage` は当面 `EN`）。`GuestBookingRepository.startGuestBooking` が NIHO と同じ順で確かめ、1 トランザクションで席を仮押さえし、予約者を `booking_guests` に記録し、価格・取消条件・NIHO の手数料・販売プラン版・受付方法を予約の snapshot に固定する。snapshot は `paymentRequired` を保存し、無料は `false`（過去snapshotで値が無ければ合計額から判定）。即時の有料予約は35分、承認後決済はサーバーで固定した24時間の仮押さえを使う。完全無料商品（大人・子ども・全offerがすべて0円）は同じトランザクション内で即時確定し、Stripe決済と決済台帳を作らない。承認後決済で0円は販売不可。1〜49円や有料・無料価格の混在も販売不可。予約には販売経路（`booking_guests.sales_channel`：体験サイトは `SITE`、ホストのサイトの予約ウィジェットは `EMBED`）を固定で持ち、埋め込みでは枠の外のページのオリジン（`https://host`）が分かればそれだけを `embed_origin` に保存する（Do Not Track の申込では保存しない。`EXPERIENCE_EMBED_ENABLED` が OFF なら読み捨てて `SITE`。[embed.md](embed.md)）。体験サイトの申込の保存と `request_fingerprint` は経路を足す前と同じ。
4. **決済または無料確定**：有料予約だけ、`createDirectCheckout` が販売者の Connect 口座に Direct charge の Checkout Session を作る。請求額・口座・手数料（`application_fee_amount`）は予約の snapshot から取る。戻り先は支払い後が `/booking/return?type=instant`（オリジンを保存した埋め込みの予約だけ `&cs={CHECKOUT_SESSION_ID}` を足し、完了ページはその Session の予約が支払い済み・支払いの確認中・仮押さえ中で申込から 2 時間以内のときだけ、保存したオリジンへ「Back to {host}」のリンクを出す。`cs` は query なので基盤のアクセスログには残るが、アプリのログ・計測・Referer には出さず、知っても読めるのはその間のオリジンだけ。承認後の支払いリンクの戻り先は変えない）、取りやめが `/experiences/{slug}/book?checkout=cancelled`（日本語は `/ja` 付き。どちらもこのサイト。#884 より前に作った Session は、期限まで従来の `/experiences/{slug}?checkout=cancelled`（詳細ページ）へ戻る）。旅行者のメールアドレスは Stripe の入力欄の初期値（`customer_email`）にだけ渡す。Session を予約に記録し（`attachCheckoutSession`、1 回だけ）、`201 { checkoutUrl }` を返す。無料予約はStripeを使わず、即時確定後に `/booking/return?type=instant&payment=free` を表示して、確認メールを案内する。
5. **確定**：有料予約の決済確定は Stripe の webhook（`/api/experience/stripe/webhook`）だけで行う。署名を確かめ、販売者の口座と金額・通貨を snapshot と照らして `confirmBookingPayment` が確定し、台帳に記入する。無料予約は申込トランザクションで確定し、確認メール・ホスト通知・開催回再計算を同じトランザクションから積む。戻り先のページは予約の完了状態を照会しない（何が届くかだけを言う）。
6. **放棄**：Session が支払われずに終わると、同じ webhook が仮押さえを解放する（`releaseGuestHold`、下の「放棄された Checkout と遅れた支払い」）。

### 事務局が承認する予約

旧おまかせ20%（#515）とNIHOサポート15%（#712）の承認制では、公開offerの `acceptanceMode=APPROVAL` を販売プラン版から読み、受付時の予約に固定する。どちらも申込から24時間の仮押さえを使う。公開POSTは `201 { checkoutUrl: /booking/return?type=managed-request }` を返す。申込の時点では決済を始めず、予約者への受付控えと事務局への新着メールを、予約の仮押さえと同じトランザクションでキューに積む。

**承認制の支払い期限（#888、Epic #883 の決定 B、migration `0111`）**：返事の期限（申込みから24時間。`GUEST_BOOKING_LIMITS.approvalHoldSeconds`）と支払いの期限（承認から24時間）は別で、言葉の上でも分ける（受付メール「席の確保は〜まで、承認されなければ終了／承認されたら承認から24時間」、承認メールの「支払期限」、完了ページ、事務局の画面の「返事の期限」と「お支払いの期限」）。
- **延ばす**：`approve` が、最初の承認（`PENDING → APPROVED`）と同じトランザクションで、仮押さえの期限（`bookings.hold_expires_at`）を `GREATEST(今の期限, LEAST(承認の時刻 + 窓, 開始 − その回の受付締切))` へ延ばす。窓は `APPROVAL_PAYMENT_WINDOW_SECONDS`（24時間。`experience-domain` に1つだけ定義し、メール・完了ページ・事務局の画面の「承認から◯時間」もここから読む）。短くはしない（開始が近いときは、元の期限か受付締切のどちらか遅い方）。承認できるのは今までどおり元の期限の中だけ（返事の期限は変わらない）。延ばした後の期限で、Stripe の最短（残り32分）を判定する。
- **席**：同じ行が同じ席を押さえ続ける（行を作り直さない）。期限切れの解放（`expireLapsedHolds`）・在庫・満席の判定・仮押さえの上限は、`hold_expires_at` を読む今の SQL のまま。承認・辞退・期限切れの解放・支払いの排他は、提供者の在庫ロックの下（今と同じ）。
- **トリガー**：`protect_booking_snapshots`（`0094`）は、トランザクションローカルの `experience.hold_extension`（その予約の行 ID）が一致する行だけ、期限が**後ろへ**動くのを許す。条件は、`HOLD` のまま（更新の前後とも）・期限が切れていない（`clock_timestamp()` より先）・新しい期限が「いま + 24時間」と、体験の開始（`occurrence_snapshot.startUtc`）を超えない、の全部。ほかの列・短くする・上限を超える・切れた期限の復活・別の行の設定は、今までどおり拒む（`booking identity and snapshots are immutable`）。`0111` は追加のみで、権限・flag は変えない。先に適用しても今の版は変わらず、適用前に新しいコードを配備すると承認が拒まれる（手順は [production-deploy.md](production-deploy.md)）。関数の `search_path` の固定（`0100`）も `0111` の定義に含む。
- **付随するもの**：延ばした期限で、カレンダーの解放（`booking_hold_expired`）を足し、未送の「リクエストの期限切れ」メール（`managed.guest.request_expired`）の送信時刻を新しい期限へ動かす（動かさないと、元の期限にその行が届き、まだ有効な予約として閉じられて、期限切れが伝わらない）。Checkout の期限は `experience-payments` の今の規則（期限の60秒前、かつ24時間以内）で、延ばした期限から決まる。
- **すでに承認済み**：支払い待ちの予約の期限は変えない（承認の再実行も `holdExtended: false` で、期限はそのまま）。
- **事務局の画面・メール・完了ページ**：期限は、サーバーが返した実際の値だけを出す。承認待ちは「返事の期限」（仮押さえの期限）、支払い待ちは「お支払いの期限（遅くとも）」（仮押さえの期限。Checkout は1分早く終わる）、承認のあとのお知らせは、承認の経路が返す `holdExpiresAtUtc`。承認メールの「支払期限」は Checkout の実際の終わりで、開始が近くて短いときだけ、その旨を足す（承認の時刻 `approvedAtUtc` と窓から判定）。「承認から◯時間」という言い方は、窓の定数からだけ作る（手で数字を書かない）。

`booking_guests.approval_status` は `PENDING → APPROVED | DECLINED` の一方向で、判断したAdminと時刻を保存する。Admin一覧には日時、人数、金額、連絡先、24時間の在庫期限を出す。承認後のCheckout Sessionを予約へ保存すると、支払い案内を同じトランザクションでキューに積む。配信時に保存済みSessionをStripeから読み、予約と照合して、利用可能な支払いリンクだけを予約者へ送る。事務局は必要に応じて同じリンクを管理画面から再表示できる。支払い後の戻り先は `/booking/return?type=instant` とする。

辞退は `PENDING` の間だけで、同じトランザクションで在庫を戻して辞退通知を積む。仮押さえ期限を過ぎた申込には、予約とStripeの状態を確認して期限切れを知らせる。処理中の支払いはStripeの結果を待ち、非同期決済の失敗が確定したときは失敗を通知する。ゲストの予約確定メールは、承認後決済・即時決済とも既存の支払い確定処理から送る。無料の即時予約では申込完了が確定となる。確定・取消は完全代行を担当する事務局と、通知先を設定した提供者へも送る。事務局用宛先は `EXPERIENCE_MAIL_REPLY_TO`、提供者用宛先は非公開の体験別設定を使う。申込状態・支払いリンクと通知の境界は #524 で検証する。

旧おまかせ20%の承認後決済の開催回に社内の担当を1人置く仕組み（#535 v0、`EXPERIENCE_OCCURRENCE_ASSIGNMENT_ENABLED`）は [occurrence-assignments.md](occurrence-assignments.md)。担当が決まっても、予約者への承認・支払い・確定は済みにならず、予約者の画面・メールにも出さない。申込みを受けた時点で担当できる人へ知らせる通知（`host.notify.assignment_request`・`host.mail.assignment_request`）も同じ文書。

## 再送と失敗

| 場合 | 応答 |
| --- | --- |
| 同じ `clientRequestKey`・同じ内容（通信失敗の再送、Stripe から戻ってもう一度押した） | 同じ予約。Session があれば、それを販売者の口座から読み戻して同じ `checkoutUrl` を返す（仮押さえの残りが新しい Session に足りなくても）。Session がまだ無ければ作る（予約ごとの Stripe の冪等キーで、作り直しても同じ Session） |
| 無料予約の同じ `clientRequestKey`・同じ内容の再送 | 同じ確定予約に対する `/booking/return?type=instant&payment=free` を返す。Stripe Session は作らない |
| 同じ key の Session が支払い済みで、webhook がまだ確定していない | 201、`checkoutUrl` はこのサイトの `/booking/return?type=instant` |
| 同じ key の Session が期限切れ | 409 `UNAVAILABLE`（画面は残席を読み直して選び直す） |
| 同じ key で内容が違う | 409 `REQUEST_MISMATCH` |
| 同じ key の予約がもう支払われた（確定・支払いの確認中） | 201、`checkoutUrl` はこのサイトの `/booking/return?type=instant`。NIHO の契約が支払い済みの再送に予約確認ページを返すのに合わせた |
| 同じ key の予約が期限切れ・取消済み、または Session がまだ無く、仮押さえの残り時間が Stripe の最短 30 分＋余裕 60 秒に足りない | 409 `UNAVAILABLE`（画面は残席を読み直して選び直す） |
| 仮押さえのあと Stripe や DB が失敗した | 503 `CHECKOUT_UNAVAILABLE`（`retryable: true`）。仮押さえは解放しない：同じ key の再送が同じ予約を使い、Stripe は同じ Session を返す。放置された仮押さえは 35 分で切れる（Session を記録できていなければ webhook では解放しない） |

誤りの status と本文は NIHO の契約（[api-contract.md](api-contract.md) §7）と同じ（`error` の 8 項目、`RATE_LIMITED` に `Retry-After`）。加えて、このサイトのページ以外からの POST は本文なしの 403、16 KB を超える本文は 413（`VALIDATION_ERROR`）、flag が off かここで売っていない体験は本文なしの 404。`BOOKINGS_ENABLED=false`（障害時の停止 #15）では checkout が 409 `UNAVAILABLE` を返す。

NIHO と違う点：失敗時の仮押さえは NIHO では「解放済み」だが、ここでは期限まで残す（上の表）。仮押さえは NIHO の 31 分に対して 35 分（Stripe の Session が最短 30 分で、仮押さえの 60 秒前に切れるため）。既存上限はメールアドレスと提供者ごとに 1 時間 5 件、決済待ちの仮押さえが予約者・商品ごとに 2 件、商品ごとに 30 件。これらに加え、Checkout開始は同じIPで10分に5回まで（raw IPは保存しない）。

### Checkout の不正対策 (#374)

この経路はカード情報をサイトで受け取らず、Stripe-hosted Checkout Session（Connect Direct charge）へ移る。Checkout開始前に、Cloudflare edgeのCF-Connecting-IPをHMAC-SHA256でdigest化し、Experience DBの共有counterで同一IPを10分に5回までに制限する（NIHO #19313 / PR #19721と同じ上限）。同一リクエストkeyの既存予約は上限判定より先に返すため、安全な再送を妨げない。counterにはIP digest・10分bucket・回数だけを置き、raw IP・端末ID・メールは保存・ログ出力しない。X-Forwarded-Forにはfallbackしない。Cloud Run originをCloudflare以外から迂回できない入口制限と、EXPERIENCE_CHECKOUT_IP_HMAC_KEYのSecret Manager設定が予約flagを開く前提。stg/prodの入口制限・Secret・受入は未確認。

Stripe-hosted CheckoutのRadarとDirect chargeの口座別設定を利用する。3DSは手動で常時要求せずStripe Radarのリスク判定へ任せる。Connected Account個別のRadar設定と拒否・追加認証のStripe test mode受入は未確認。

IP制限の拒否は429 RATE_LIMITEDとRetry-Afterで返し、予約やメールの存在を示す理由は返さない。待機後は同じ内容・keyで再送でき、IP counterの拒否分類はraw値を含めず構造化ログへ記録する。信頼できるIP headerが無い場合は503 CHECKOUT_UNAVAILABLEでfail closedにする。Stripe test-modeでのRadar/3DS実動作は未検証として扱う。

## 放棄された Checkout と遅れた支払い（第4段）

旅行者が Stripe の画面を閉じても、Session は期限（仮押さえの 60 秒前。作成から 30〜34 分）まで開いている。Stripe の画面の「戻る」（`?checkout=cancelled`）も Session を終えない。

- **席を戻す**：Session が支払われずに終わると、Stripe が `checkout.session.expired` を送る（遅れて決済する手段の失敗 `checkout.session.async_payment_failed` も同じ扱い。今はカードだけなので起きないが受ける）。webhook は署名・`source` の印・口座を支払いのイベントと同じく確かめ、`GuestBookingRepository.releaseGuestHold` が、提供者の在庫ロックの下で次の予約だけを `EXPIRED` にして開催回の再計算を積む：まだ `HOLD` で、記録した Session（`booking_guests.checkout_session_ref`）がこの Session で、イベントの口座が予約の販売者。
- **何も変えない場合**：同じイベントの再送、もう期限切れ・確定・支払いの確認中・取消の予約、記録と違う Session、Session がまだ記録されていない予約（仮押さえは期限で切れる）。口座が販売者と違うイベントは拒み（Stripe に 503、記録しない）、支払いの確定と同じく調べる対象にする。
- **記録**：イベントは支払いと同じく `stripe_webhook_events` に 1 回だけ記録する。結果は席を戻したら `EXPIRED`、何も変えなければ `IGNORED`（`0026` で 2 値を足した。今の書き手が書く 3 値はそのまま）。
- **webhook の応答**：ほかのサービスの Session・関係ないイベントは 204、署名や形の誤りは 400、予約が見つからない・口座が違う・DB の一時的な失敗は 503（Stripe が再送する）。ログには失敗したことだけを出し、本文・予約 ID・Session は出さない。
- **定期 job は要らない**：保存済みの在庫（`evaluateStoredInventories`）と仮押さえの上限は、`hold_expires_at` を過ぎた `HOLD` をもともと数えないので、webhook が届かなくても席は期限で戻る。カレンダーの再計算も仮押さえを作ったときに期限の時刻で積んである。期限を過ぎて `HOLD` のまま残った行は、その提供者の次の申込（`startGuestBooking`）が、同じトランザクションの中で在庫と上限を数える前に `EXPIRED` にする（1 回 100 件まで。数える答えは変わらず、状態を正しくするだけ）。
- **遅れた支払い**：仮押さえを解放したあとに `checkout.session.completed` が届くと（期限の直前に払われ webhook が遅れた等）、`confirmBookingPayment` は予約を `PAYMENT_REVIEW` にし、台帳に入金を記入し、`booking.payment_review_required` を outbox に積む。席は取り直さない（保存済みの在庫は `PAYMENT_REVIEW` を数えない）。席はもう別の予約者のものかもしれない。NIHO サポートが Admin の「予約」で、受け取った額を全額返金して取り消す（第7段、下の「取消と返金（第7段）」）。それまで予約は支払いの確認中のまま残り、予約者の情報も消さない。
- **Stripe の設定**：体験の Connect webhook の endpoint に `checkout.session.expired` と `checkout.session.async_payment_failed` を足す（未設定なら仮押さえは期限で切れるだけで、ほかは変わらない）。先に `0026` を適用する。

## 予約者へのメール（第5段）

このサイトで売った予約の確認メールは、NIHO ではなくこのサイトが送る。NIHO で売る商品の予約は今までどおり NIHO が送る。

- **いつ・何を**：webhook が `confirmBookingPayment` で予約を確定すると、同じトランザクションで outbox に `booking.confirmed` が積まれる（payload は予約 ID だけ）。メール job はこのサイトの予約（`booking_guests` の行がある予約）の行だけを `GuestMailOutbox` で取り、予約者に「Your booking is confirmed: {体験}, {日付} {時刻}」を送る。本文は体験名、日付と開始時刻（日本時間。ホストが動かした回はその時刻）、大人と子どもの人数、支払った合計、予約時に固定した取消条件（無料取消の期限の時刻つき。期限を過ぎていれば返金なしと書く）、ホスト名、予約番号（public booking id）、体験ページへのリンク。集合場所は書かない（今は NIHO の内容のため）。ホストが集合の詳細を伝えることと、このメールへの返信は NIHO サポートに届くことを書く。予約ページ（第6段）が開いているときは、送る直前に発行した一度きりの grant で「View your booking」のリンク（`{SITE_URL}/bookings/open#g=<grant>`）を入れる（下の「予約者の予約ページ」）。ホストの返信（予約前の質問）も同じ job が送る（[guest-questions.md](guest-questions.md)）。
- **送り方**：NIHO と同じ SMTP 事業者・既存の共有資格情報を使い、nodemailer で送る（`apps/web/src/lib/mail/`）。Experience 専用のメール事業者・資格情報は追加しない（NIHO #19312 の2026-11-03決定）。From は `EXPERIENCE_MAIL_FROM`（表示名とアドレス）、Reply-To は `EXPERIENCE_MAIL_REPLY_TO`（NIHO サポート）。本文は英語の text と最小限の HTML、外部画像・計測・外部読み込みは無く、リンクは `SITE_URL` からの絶対 URL。#376 の集合案内だけ、権利確認済みの写真を MIME inline attachment として同封する。予約者の名前は挨拶にだけ出し、アドレスは宛先にだけ使う。port 465 は最初から TLS、ほかの port は STARTTLS 必須（平文では送らない）。`Auto-Submitted: auto-generated` を付ける（不在の自動返信を抑える）。nodemailer のログは使わない（宛先や本文が出るため）。
- **失敗**：接続・timeout・TLS・ログイン・送信者の拒否・4xx は一時的な失敗で、2・4・8・16・32・60・60 分待って送り直し、8 回目で諦める（約 3 時間）。宛先や本文への 5xx は恒久的な失敗で、送り直さずに閉じる。SMTP への接続やログイン自体が失敗した回は、残りのメールを試さずに送り直しへ回す（障害時に 1 回の実行がメールの数だけ timeout を待たないため）。予約者の情報がもう消えている、または予約がもう確定でない（取消済み）ときは送らずに閉じる。送ったあとに記録できずに lease（2 分）が切れると、もう一度送ることがある（at-least-once）。
- **配信後の不達・苦情（#375 / NIHO #19312 / #128）**：対象は予約メール（outboxの確定・予約リンク・案内・お知らせ・お礼）と、予約のスレッド（`guest_question_threads.booking_id` があるもの）でホストの返信とNIHOサポートの代理連絡（author `SUPPORT`）を予約者へ送るメール。予約前の質問への返信は対象外で、refを付けずに今までどおり送る（抑止の持ち主である `booking_guests` の行が無いため）。SMTPが受け付けた対象メールへ、Experienceは `ex1_<32 lowercase hex>` の配信refを `X-NIHO-Mail-Ref` として付ける。refは送信前の最初のclaimで刷り（outboxは `outbox_messages.mail_delivery_ref`、予約のスレッドは `guest_question_messages.mail_delivery_ref`、`0063`）、一時的な失敗の再送でも変わらない。NIHOはDSNの同refをExperience宛てに返すとき、宛先・件名・本文・SMTP診断を含めない。`CORRELATED_DSN` はメールに含めたopaque refとの一致を表し、送信providerのreporter認証を意味しない。Experienceは自分のoutboxと予約のスレッドのメッセージだけでrefを照合し（どちらにも無ければ `UNMATCHED`）、どちら由来でも同じ台帳 `guest_mail_delivery_feedback` へイベントをPIIなしで記録する。`NO_SUCH_ADDRESS` と `NO_SUCH_DOMAIN` のDSNだけを同じproviderの同じメール先に対する後続メール（予約メールと予約のスレッドのメール）から抑止し、関連するホストへ予約画面への通知を送る。他の相関済みDSNも記録しホストに知らせる。抑止状態とイベント記録は予約者PIIの消去時に削除する。NIHOのARF候補は `UNVERIFIED_ARF` として記録するだけで、苦情の自動認定・抑止・ホスト通知をしない。Gmail OAuthは受信箱へのアクセスを認証するだけでARF報告元を認証しないため、provider固有の署名/認証契約が確認されるまで運営の手動確認に留める。NIHO側outboxは送信失敗をbackoffで再試行し、pending件数をjobログへ出す。詳しい再送確認は [不達取込runbook](../../ops/runbooks/outbound-email-bounce-detection.md) を参照。
- **配信フィードバックの接続条件**：Experienceの `POST /internal/experience-mail-feedback/v1/events` は、`EXPERIENCE_MAIL_FEEDBACK_AUDIENCE` と `EXPERIENCE_MAIL_FEEDBACK_SERVICE_ACCOUNT_EMAIL` が揃ったときだけ開く。NIHO APIは `EXPERIENCE_GUEST_MAIL_FEEDBACK_URL` と `EXPERIENCE_GUEST_MAIL_FEEDBACK_AUDIENCE` が揃ったときだけ配信outboxを送る。どちらも実行環境のURL・service accountを推測して設定しない。現在のPRでは契約と処理を実装するが、実配備・service account間の認証・実メールの到達は未確認。
- **日本語化Eへの引継ぎ契約**：新しい英語の画面・メール文言は `BookingForm` の429待機、予約ページの集合案内と当日のメッセージ導線、出欠済み予約へのレビュー依頼・投稿画面、開催回中止後の取消・返金状態を対象にする。レビュー投稿資格は記録済み `ATTENDED` のみで、`NO_SHOW` と出欠未記録は対象外。予約に固定した取消条件と設定済みの写真・集合案内だけを表示し、レビュー期限・未記録出欠の補完・取消条件は新設しない。Eは文言の翻訳とアクセシビリティ表現を引き継ぎ、資格・状態遷移・メール送信条件はAPI/store契約のまま維持する。
- **戻り先のページ**：`/booking/return` はExperienceの予約だけを受け付ける。Stripe Checkout後に届く仮押さえ・支払い結果を照合し、予約完了を推測表示しない。
- **`booking.confirmed` の処理済み**：このサイトの予約の行の `processed_at` はこの job が使う。ほかの予約の行と、ほかの topic には触らない（ホストの push job がこの topic に触らないのと同じ）。同じ出来事を別に処理するもの（ホストへの通知など）は別の topic を積む。outbox の行は処理済みを 1 つしか持たないため（ホストへの push は `host.notify.new_booking`、下の「ホストへの通知」）。
- **job**：`POST /internal/experience-jobs/v1/drain`。Cloud Scheduler が毎分、専用のサービスアカウントの Google ID token（audience は `EXPERIENCE_JOBS_AUDIENCE`）で呼ぶ。ホストの push job（`/internal/host-push/v1/drain`）と同じ形。1 回の実行は ①ホストの返信（予約前の質問と、6b からは予約ごとのメッセージ）②予約の確認 ②' 取消・返金・依頼へのお断りのお知らせ（第7段）②'' 前日集合案内（#376。個別の確定予約 snapshot を使う）③「Find your booking」のリンク（第6段、予約ページが開いているときだけ）③' Stripe が受けていない返金の自動再送（第7段の7b、`EXPERIENCE_GUEST_BOOKING_ENABLED` が on で Stripe の platform key があるときだけ。下の「取消と返金（第7段）」）④旅行者の質問・答えの日本語訳（10 件まで、`EXPERIENCE_TRANSLATION_ENABLED` のときだけ。[guest-questions.md](guest-questions.md) の「翻訳」）⑤予約者の情報の消去 ⑥質問の消去 ⑦予約ページの使えなくなった grant とセッションの削除、30 日を過ぎた集合案内 snapshot の削除（第6段・#376）の順で、各段は独立している（1 つが失敗しても残りは動く）。①②②'②''③はメールを 1 件ずつ送る直前に取る（リースは 1 通の送信だけを覆い、待っているメールのリースが切れて別の実行に取り直されることはない）。各段 20 件（③'は 10 件）・40 秒まで、一時的な失敗が出たらその段の残りは次の回へ回す。⑤⑥は各 200 件、snapshot は 500 件、⑦は grant とセッションを各 500 件まで。応答と 1 行のログは件数だけで、宛先・名前・token・本文・DB の文は出さない。どれかの段が失敗した回は件数とともに 503。flag が off なら 404、設定したサービスアカウント以外は 401、Google の鍵・experience DB・SMTP の資格情報が無ければ 503。
- **保存期間**（オーナー決定 2026-10-31）：予約者の名前・アドレス・電話・備考・回答・UTM・埋め込み先のオリジン（`embed_origin`。販売経路 `sales_channel` は残す）は体験の終了（取り消した予約は取消）から 1 年で消す（`eraseGuestData`）。同じときに、その予約のホストとのメッセージ（スレッドと本文、6b）も消す。支払いの確認中（`PAYMENT_REVIEW`）の予約、返金が済んでいない予約（Stripe が答えていない・処理中・失敗してサポートが閉じていない）と取消の依頼が開いている予約は残す（第7段）。消すときは、ホストの取消のメモとサポートのお断りの言葉も消す。異議申し立ては、扱うようになったときに除外へ加える。質問は最後のメッセージから 1 年でスレッドごと消す。
- **設定**：`EXPERIENCE_GUEST_MAIL_ENABLED=true`（http mode だけ）のとき、`EXPERIENCE_DATABASE_URL`、`EXPERIENCE_SMTP_HOST`・`EXPERIENCE_SMTP_PORT`・`EXPERIENCE_SMTP_USER`・`EXPERIENCE_SMTP_PASSWORD`、`EXPERIENCE_MAIL_FROM`・`EXPERIENCE_MAIL_REPLY_TO`、`EXPERIENCE_JOBS_AUDIENCE`・`EXPERIENCE_JOBS_SERVICE_ACCOUNT_EMAIL` と https の `SITE_URL` が無いとサーバーは起動しない（誤りのメッセージは設定の名前だけで、値を出さない）。SMTP のユーザーとパスワードは使う場所で読み、`config` に置かない。
- **配備時の作業（この PR では行わない）**：`0050_booking_meeting_guides.sql`、`0051_checkout_ip_rate_limit.sql`、`0057_guest_mail_delivery_feedback.sql`、`0063_guest_message_mail_delivery_ref.sql`（`guest_question_messages` への列と一意indexの追加だけで権限は変わらない。新しい版より先に適用する）を適用し、`scripts/gcp/experience-db-grants.mjs` のruntime role権限を反映する。メールjobのCloud Scheduler（毎分・POST・OIDC token）とサービスアカウントを用意し、NIHOの既存共有SMTP SecretをExperience実行環境へ参照配線する（専用資格情報や事業者は追加しない）。予約flagを開く前に32 byte以上の `EXPERIENCE_CHECKOUT_IP_HMAC_KEY` とCloudflare以外からCloud Run originへ到達できない入口制限を確認する。#376 の前日案内producerにはhost push Scheduler/service accountも要る。#375 callback の実行identityとURL/audience、実送信メールのFrom/Return-Path・認証alignment・受信箱到達は未確認。

### SMTP受付後の結果不明・DB記録停止（#375）

SMTPがメールを受け付けた直後に応答が失われるケースと、SMTP成功後にoutbox完了記録が失敗するケースは、SMTPとDBを1トランザクションにできないためat-least-onceで扱う。leaseの期限後に再送され、受信箱で同じ案内が重複する可能性がある。Experienceのguest mail retryは同じ `X-NIHO-Mail-Ref` を維持し、DSNの相関・callbackは冪等にする。これは送信のexactly-onceを保証するものではない。今回のsynthetic job検証では、SMTP成功後の完了記録失敗でjob stepがunavailableを返し、次回runで同じrefを付けた再送になることを確認する。

## 予約者の予約ページ（第6段）

オーナー決定（2026-10-27）：旅行者は体験サイトで完結し、会話と取消のある予約ページは `/bookings/{publicBookingId}` に置く。旅行者のアカウントと「すべての予約の一覧」は作らない。オーナー決定（2026-10-31、#285）：確認メールのリンクから、その 1 件の予約のセッションに入る（設計 v1）。この段の前半（6a）は読むだけのページで、メッセージは 6b。取消は第7段で足した（下の「取消と返金（第7段）」）。

見直し（オーナー決定 2026-11-14、[ADR 0004](adr/0004-niho-account-login.md) §8）：旅行者のアカウントは任意で作れるようにする。入口は NIHO の名前を出さない Google のボタン（LINE は NIHO の LINE プロバイダー切替〔2027-01〕のあと、Apple は NIHO の web 対応後。一番下に小さく「NIHO アカウントでログイン」）。ゲスト予約と、この予約ごとのセッションは残す（アカウントが無くても、予約・メッセージ・取消はいままでどおり）。**実装**（[#597](https://github.com/niho-life/niho-experience/issues/597)、フラグ `EXPERIENCE_TRAVELER_ACCOUNTS_ENABLED`、既定 OFF）：英語の `/account/sign-in` と `/account`、旅行者だけの表（`traveler_accounts`・`traveler_sessions`、migration `0085`）と cookie。ホストアカウント（`hst_`）とは別で、旅行者のセッションでは `/host`・`/write` に入れない。詳細は [traveler-accounts.md](traveler-accounts.md)。**予約・メッセージ・レビュー・通訳とアカウントの結び付け（予約の一覧・履歴）は、まだ決めていない**（Epic #591 の未決事項）。いまのアカウントには何も結び付かず、予約ページ・予約のセッションは、アカウントがあっても変わらない。

- **リンクは何か**：メールのリンク `{SITE_URL}/bookings/open#g=<grant>` は、その 1 件の予約を開ける持参人の資格（bearer credential）で、本人確認でも強い認証でもない。メールを読める人・転送された人は、まだ使われていなければ開ける。メールとページは「転送しないで」と書く。
- **流れ**：
  1. メール job が確認メール（第5段）と「Find your booking」のメールを組むときに、メールごとに一度きりの grant を発行する（`GuestBookingAccess.issueBookingAccessGrant`）。token は 32 byte の乱数（base64url）で、生の値はメールのリンクの fragment にだけある。DB には SHA-256 だけを置く。
  2. `/bookings/open`（client）は fragment から grant を読み、すぐに `history.replaceState` でアドレスバーから消してメモリだけに置く。予約の内容は何も読まず、「Open your booking」のボタンだけを出す（リンクを開いて JavaScript を走らせるスキャナーは何も開かない）。押すと `POST /api/public/bookings/session` へ `{ grant }` を送る（same-origin の確認は public-http.ts と同じ。`referrerPolicy: "same-origin"`）。
  3. 経路は grant を使用済みにして同じトランザクションでセッションを作り（`openBookingSession`。1 つの grant は 1 回だけ）、その予約の cookie を付けて `{ publicBookingId }` を返す。ページは `/bookings/{publicBookingId}` へ移る（`location.replace`。戻るでこのページに戻らない）。不明・使用済み・期限切れ・取り消された grant と、開けない予約は区別せずに本文なしの 404 で、ページは「This link can't be used any more」と「Send me a new link」（下の「Find your booking」）。
  4. `/bookings/{publicBookingId}`（サーバーで描く）はその予約の cookie だけを読み、`readBookingSession` で予約を読む。cookie が無い・セッションが無効・ID が予約の形でないときは、どれも同じ中立のページ（「Open this booking from your email」と「Send me a new link」）で、予約があるかどうかを示さない。DB が答えないときは「We couldn't open your booking」（予約の有無によらない）。
- **出すもの**：体験名（体験ページへのリンク）、日付と開始時刻（予約の occurrence snapshot、日本時間）、大人と子どもの人数、支払った合計、予約時に固定した取消条件と無料取消の期限、ホスト名、状態（確定・支払いの確認中・取消済み）、申込の日時、予約番号、予約者自身の名前。メールアドレス・電話・メモ・回答は出さない（store が返さない）。ホストとのメッセージは 6b で足した（下の「予約ごとのメッセージ（第6段の続き）」）。取消は第7段の「Cancel」（下の「取消と返金（第7段）」）。支払いの確認中は「席はまだ確保されていない、NIHO サポートから連絡する」、取消済みはだれが取り消したか（決まった理由の英語）と取消の日時、返金の状態。確定済みの予約は、取消の操作が出ない状態（取消の依頼中・お断りのあと・体験の終了後・ホストへ相談する独立販売）でも、予約時に固定した取消条件を、押すボタンも予約ページも指さない言い方（`cancellationTermsWords(…, "plain")`）で出す。承認前のメール（リクエスト受付・支払いの案内）の取消条件も同じ言い方で、「今」は送る時刻で判定する（仮押さえの期限ではない）。ホスト都合の取消のあとの「ほかの日を見る」は、体験が公開中（公開ページと同じ SQL の部品）で予約を受け付けているときだけ。そうでなければ体験の一覧へ。独立販売の予約には、NIHO を2つ目の連絡先（「会えないときは」のメール）として出さない。
- **開ける予約**：`CONFIRMED`・`PAYMENT_REVIEW`・`CANCELLED` で、`booking_guests` の行があるもの。仮押さえ（`HOLD`）・放棄（`EXPIRED`）・予約者の情報を消した予約は開けず、grant も発行しない。
- **cookie**：名前は `__Host-nb_<予約 ID の SHA-256 の先頭 8 文字>`（予約ごとに 1 つ。1 台の端末で複数の予約を持てる）。値は生のセッション ID（32 byte の乱数。DB には SHA-256 だけ）。`Secure; HttpOnly; SameSite=Lax; Path=/`、`Domain` なし、`Max-Age` はセッションの絶対期限まで。JavaScript から読めず、storage にも置かない。ページはその予約の名前の cookie だけを読み、セッションも開いた 1 件の予約しか読まない。
- **期限**：grant は発行から 30 日（体験の終了から 30 日を越えない）で、1 回だけ。セッションは 30 日使わなければ切れ（最後の利用は 1 時間に 1 回だけ書く）、体験の終了から 30 日で必ず切れる。体験の終了から 30 日を過ぎた予約には grant を出さない。
- **サインアウト**：「Sign out on this device」は `POST /api/public/bookings/sign-out`（`{ publicBookingId }`、same-origin）。その端末のセッションを終え（`endBookingSession`）、cookie を消す。セッションの有無によらず 204。
- **サポートによる取り消し**：`GuestBookingAccess.revokeBookingAccess(publicBookingId)` が `booking_guests.access_version` を上げ、それまでに出した grant とセッションがすべて使えなくなる（その後に送るリンクは使える）。画面と経路はまだ無く、サポートの作業として呼ぶ。
- **Find your booking**：`/bookings` でメールアドレスを入れると `POST /api/public/bookings/link`。`requestBookingLink` が、そのアドレス（`lower`）の確定・支払いの確認中・取消済みの予約のうち、体験がこれからか終わって 30 日以内のものに、outbox に `booking.access_link`（ID だけ）を積む（#885：取消済みの予約ページも、返金の様子を見られるよう、30 日は開く）。10 件の上限は、確定と確認中を近い順に先に数え、取消済みは残りの枠だけに使う（取消済みのために、確定済みのリンクが押し出されない）。予約ごとに 1 時間 3 通まで（アドレスごとの advisory lock の下で数える）。経路の答えは一致の有無・上限によらず同じ 202 で、ページは「If we have a booking for this address, we've emailed you a link.」。形の誤ったアドレスだけ 422。メールは request の中では送らず（応答の時間をそろえる）、job が送る直前に新しい grant を発行して「Your booking link: {体験}, {日付} {時刻}」を送る。そのときに予約が消去済み・期限切れなら送らずに閉じる（取消済みは、ページが開くので送る）。一時的な失敗は 2・4・8・16 分待って送り直し、5 回で諦める。IP アドレスは保存しない。
- **掃除**：メール job の最後の段（`purgeExpiredAccess`）が、使用済み・期限切れの grant と、サインアウト・期限切れのセッションを消す（各 500 件まで）。
- **flag**：`EXPERIENCE_GUEST_BOOKING_ENABLED` と `EXPERIENCE_GUEST_MAIL_ENABLED` の両方が on のときだけ、3 つのページと 3 本の経路が開く（どちらかが off なら 404）。予約の flag が off の間、job は確認メールにリンクを入れず、「Find your booking」のメールも送らない（行は残る）。新しい設定は無い。
- **ヘッダー**：`/bookings` と `/bookings/*` は `Cache-Control: private, no-store`・`X-Robots-Tag: noindex`（next.config.ts）、ページは `referrer: no-referrer`・noindex。経路の答えも `private, no-store`・`no-referrer`・noindex で、本文・token・アドレスはログに出さない。`/bookings` で開いた文書では Umami を読み込まない（`shouldStartUmami`。送信前処理ももとから `/bookings` を送らない）。
- **防ぐもの**：
  - メールのスキャナーとリンクのプレビュー：grant は fragment にあり、GET ではサーバーに届かない。JavaScript を走らせても、ボタンを押すまで何も送らない。
  - Referer・アクセスログ・プロキシ・計測への漏れ：grant は fragment、セッションは HttpOnly cookie で、どちらも URL のパスや query に入らない。fragment はすぐに消し、ページは `no-referrer`。
  - ほかの予約の読み取り：セッションは開いた 1 件の予約だけを読み、予約 ID と照らす。cookie も予約ごと。
  - CSRF：POST は Origin（と送られるなら Sec-Fetch-Site）がこのサイトのものだけ。cookie は `SameSite=Lax` で、ページの GET は何も変えない。
  - cache：ページも経路も `private, no-store`。
  - DB の中身の漏えい：grant とセッションは SHA-256 だけ。
  - 予約の有無の推測：中立のページと「Find your booking」の答えは、予約の有無で変わらない。
- **防がないもの**：
  - 盗まれたメールボックス・転送されたメール：メールを読める人はリンクを使える（まだ使われていなければ）。「Find your booking」のメールもそのアドレスに届く。気づいたらサポートが `revokeBookingAccess` で止める。
  - 開いたままの端末：その端末の cookie で予約を読める（サインアウトか期限まで）。
  - 応答が届かなかった開封：grant を使ったあとに応答が失われると、そのリンクはもう使えない（新しいリンクを頼む）。
- **runtime role**：`booking_access_grants`・`booking_sessions` の SELECT・INSERT・UPDATE・DELETE（`scripts/gcp/experience-db-grants.mjs`）。`booking_guests`（`access_version` の UPDATE）と `outbox_messages` は今までの権限で足りる。先に `0029` を適用する（既存の書き手は新しい表と列を読まないので、新しい版より先に適用してよい）。

### 予約後の集合案内（#376）

ホスト OWNER は体験詳細の「体験ページ」タブ › 「集合場所」の末尾から、体験ごとの集合案内を保存する。`/host/booking-guides` は providerId を保ったまま `/host/experiences` へ転送する。`GET/PUT /host/api/products/{productId}/booking-guide` は `EXPERIENCE_HOST_PUBLICATION_API_ENABLED` と既存の OWNER BFF 境界を使い、公開原稿・販売条件・取消条件は変更しない。保存は `expectedVersion` で競合を検出し、ページ原稿の保存とは独立している。写真は同じ商品の権利確認済み READY media だけを選べる。

- 内容は集合場所の目印・住所・道順・入口説明・HTTPS地図URL・写真・持ち物・雨天時の案内。電話番号はこの契約に含めない。公開商品ページ・公開API・未確定予約には出さない。
- 支払い確定 transaction で、現在の案内を予約単位の変更不可 snapshot に写す。設定が空だった予約は、開催前に初めて案内を保存した時だけ snapshot を作る。後の編集は既存予約へ反映しない。
- 予約ページは `CONFIRMED` のときだけ snapshot を返す。取消後は案内と写真を返さない。写真は booking session cookie で同じ予約を確認する no-store route から配信する。
- 開始の24時間前に個別の outbox 行を処理し、予約日時を件名にしたメールを送る。24時間以内の予約確定はすぐ送信対象になり、booking ID の冪等キーで再実行しても二重に積まない。送信時に取消済み・消去済み・開催開始後なら閉じる。集合写真は remote URL ではなく inline attachment。予約ページへのリンクは既存の一度きり grant の fragment に置く。
- 予約当日は予約ページの既存メッセージ欄から「遅れています」「集合場所が見つかりません」「その他」の定型文を入力できる。送信は既存 `GuestBookingMessages.sendMessage` を使い、確認済み予約の当日だけ表示し、取消後・他予約の session からは送れない。
- host の master guide は次の更新まで保持する。予約単位 snapshot は予約ページの絶対期限（開催終了の30日後）を過ぎた後に job が削除する。未確定の retention/access/recipient policy は追加していない。

## 予約ごとのメッセージ（第6段の続き）

オーナー決定（2026-10-27）：予約ページに、ホストとの会話と書く欄を置く。旅行者のログインは予約ごとのセッション（第6段）だけ。オーナー決定（2026-10-31）：メールでの受信はしない（予約者はサイトで書く）。ホストは日本語で書き、英語を確かめて送る（第5段の Claude API の下書き）。予約者の文は job が日本語に訳す。ホストへは push（`GUEST_MESSAGE`、止められる）で知らせる。

- **置き場所**：予約前の質問と同じ表（[guest-questions.md](guest-questions.md)）に、予約 1 件につきスレッドを 1 つ（`0032`）。`guest_question_threads.booking_id`（`booking_guests` への複合 FK、提供者と予約で一意）。予約のスレッドは名前・アドレス・話題・要求キーを持たず、予約者の名前とアドレスは `booking_guests` から読む（写さない）。言語は予約から写す（訳の段が読む）。予約者が予約ページで書いたメッセージは出所 `BOOKING_PAGE`。
- **書ける間**：予約が確定（`CONFIRMED`）か支払いの確認中（`PAYMENT_REVIEW`）で、体験の終了から 30 日まで（予約者もホストも同じ）。取消済み・30 日を過ぎた予約は、履歴を読むだけ。同じ規則を store がトランザクションの中で確かめる（`BookingMessagesClosedError`）。
- **予約者の側**（`/bookings/{id}`、有効なセッションで）：「Messages with your host」に、予約者自身の文とホストの英語（ホストの日本語は出さない）を時刻（体験の時間帯）つきで並べ、書ける間は欄（1〜1000 文字）と「Send message」。`POST /api/public/bookings/messages`（`{ publicBookingId, clientRequestKey, message }`、same-origin、その予約の cookie のセッション）。ページは同じ文のあいだ同じキーを使い、答えが届かなかった再送は同じメッセージになる（違う文で同じキーは 409 `CONFLICT`、ページは新しいキーで送り直す）。送れたら欄を空にして「Sent」と出す。閉じた予約は 409 `CLOSED`（「This booking no longer takes messages」、欄を消す）、1 予約 1 時間 10 通を超えると 429 と `Retry-After`（「Please try again in N minutes」）、空・長すぎは 422、セッションが無ければ予約ページと同じ 404、届かなければ「Trying again is safe」。メッセージだけ読めないときは、予約はそのまま出し、その場所に「We couldn't load your messages」と出す。最初のメッセージがスレッドを作る。
- **ホストの側**（「メッセージ」、OWNERだけ）：Experience予約のスレッドを予約前の質問と同じ一覧に並べ、予約の日付・開始・人数（`HostThread.booking`）を付ける。返信は質問と同じ（英語にする → 確かめて送る、`PENDING`＝送信待ち）。「予約を見る」はExperienceの予約一覧を直接開く。閉じた予約のスレッドは返信欄の代わりに「この予約にはメッセージを送れません」。
  - **予約から開く**：予約の詳細の「メッセージを開く」と、この回の 1 人ごとの「メッセージ」・「参加者に連絡する」は `/host/messages?booking={予約番号}`。スレッドがあれば開き（既読）、まだ無ければ空のスレッドを出し、ホストの最初の送信がスレッドを作る（`replyToBooking`。同じコマンド ID の再送は同じメッセージ）。ほかの提供者の予約・仮押さえ・消去済みは 404。
  - **どちらが開くか**：質問の flag（`EXPERIENCE_GUEST_QUESTIONS_ENABLED`）と予約ページ（予約とメールの flag）の片方だけが開いているときは、その種類のスレッドだけを出す（`listThreads` の `kind`）。
- **予約者へのメール**：メール job の段 ①がホストの返信と同じく 1 件ずつ取る（`claimReplyDeliveries` が `kind: "BOOKING"` を返す。宛先は予約者の記録から）。題は「{ホスト} sent you a message about your booking: {体験}, {日付} {時刻}」、本文は挨拶（名前はここだけ）、ホストの英語、体験・日付・時刻・予約番号、予約ページが開いていれば送る直前に発行した一度きりの grant の「View your booking」（`{SITE_URL}/bookings/open#g=<grant>`、質問の返信ページのリンクは使わない）、このメールへの返信は NIHO サポートに届くこと。grant を出せない（予約ページが off、開けない予約）ときはリンクなしで送る。予約者の記録が消えたメッセージは送らずに `FAILED`。失敗と再送は質問の返信と同じ。NIHOサポートの代理連絡（`kind: "BOOKING_SUPPORT"`）も同じ段で送る。どちらも最初のclaimで配信ref（`mail_delivery_ref`）を刷って `X-NIHO-Mail-Ref` に付け、再送でも同じrefを使う（上の「配信後の不達・苦情」）。予約者のアドレスが確定した宛先不明で抑止されていれば、期限の来たメッセージを送らずに `FAILED` にする（再試行しない・送信済みにしない。予約メールのoutboxが抑止した行を閉じるのと同じ扱い）。ホストには不達のpushが別に届く。
- **訳と push**：予約者のメッセージは質問と同じ `guest_question.received` を積み、訳の段（[guest-questions.md](guest-questions.md) の「翻訳」）が日本語にする。ホストへの push は `host.notify.booking_message`（payload は `{ v: 1, threadId, messageId, experienceTitle, startsAt, seats }`、名前・本文は無い）で、`enabledFor(providerId, "GUEST_MESSAGE")` がオフなら送らない。ロック画面は「予約者から連絡があります」と体験名・日時・人数、タップで `/host/messages?thread=…&providerId=…`、tag は `booking-message-{threadId}`。
- **データの境界**：予約者のアドレスはホストの画面・API・outbox・ログ・URL に出さない（スレッドにも写さない）。ホストの日本語は、英語で申し込んだ予約者には送らず、予約ページにも出さない（日本語で申し込んだ予約〔`guest_language = JA`〕には、ホストが書いた日本語を書いたまま送り・出す。#59）。経路のログはエラーの class 名だけで、本文は出さない。
- **消去**：予約者の情報の消去（`eraseGuestData`、体験の 1 年後）が、同じ予約のスレッドとメッセージを消す。質問の消去（最後のメッセージの 1 年後）は予約のスレッドを消さない。
- **flag と配備**：新しい flag は無い。予約ページ（`EXPERIENCE_GUEST_BOOKING_ENABLED` と `EXPERIENCE_GUEST_MAIL_ENABLED`）が開いているときだけ、経路・予約ページの会話・ホストの予約のスレッドと予約・この回からのリンクが開く。先に `0032` を適用する（追加と CHECK の広げだけで、今の書き手は質問のスレッドだけを書くので、新しい版より先に適用してよい）。runtime role の権限は増えない（`guest_question_threads` の INSERT・UPDATE・DELETE と `guest_question_messages` の INSERT・UPDATE は既にある）。

## ホストへの通知（第5段）

このサイトで受けた予約が確定すると、ホストのアプリに「新しい予約・申込」を push する。

- **いつ**：`confirmBookingPayment` が予約者の予約（`booking_guests` の行がある予約）を `CONFIRMED` にしたトランザクションで、outbox に `host.notify.new_booking` を 1 行積む（重複キーは予約 ID。webhook の再送で増えない）。支払いの確認中（`PAYMENT_REVIEW`、席が無い）と、予約者の記録の無い予約は積まない。
- **送る**：既存の通知 job（`POST /internal/host-push/v1/drain`、#177、[host-pwa.md](host-pwa.md)）。設定 › 通知の「新しい予約・申込」（`NEW_BOOKING`）は止められない種類なので、設定を読まずに送る。24 時間より古い行は送らずに閉じる。
- **中身**：payload は `{ v: 1, bookingId, experienceTitle, startsAt, seats }`（`seats` は大人と子どもの人数、`startsAt` は予約の開催回の snapshot、体験名は 200 字まで）。予約者の名前・アドレス・金額は入らない。ロック画面は「新しい予約・申込」と体験名・日時（日本時間）・人数。タップで `/host/bookings?booking=…&providerId=…`（ここで受けた予約の一覧で、その予約を開く）。tag は `booking-{予約 ID}`。
- **メール**（#194、オーナー決定 2026-11-01。`EXPERIENCE_HOST_MAIL_ENABLED`）：同じ予約の確定（`host.mail.new_booking`）と、予約者かサポートによる取消（`host.mail.cancellation`）を、提供者の OWNER へメールでも送る（予約の画面を読めるのは OWNER だけなので、push と違い EDITOR・VIEWER には送らない）。下の「ホストへのメール」。

## ホストへのメール（#194）

オーナー決定（2026-11-01、[#194](https://github.com/niho-life/niho-experience/issues/194#issuecomment-6551695490)）：通知先は本人が変更・確認できる。現在の app-connect はメールとNIHO user IDを返さないため、初回はOWNERが通知先を入力して確認する。以前に確認済みのアドレスは保持する。

- **既定宛先**：NIHO app-connectのtoken交換応答にemail claimがない場合、ログインからemailを複写しない。宛先がないExperience OWNERは、設定 › 通知で自分のメールアドレスを入力し、確認メールの一度きりリンクを開いてから通知を受け取る。provider-scopedの宛先keyはserverがNIHO Host v1から確認した`nihoUserId`を使い、`ownerUserId`、token、connection IDから本人を推測しない。
- **宛先の変更**（設定 › 通知 › 宛先、[design-system.md](design-system.md)）：provider OWNERは自分のprovider-scoped通知先を見て変更できる。商品の運営者だけの人は、自分が所有するproviderが一意に分かる場合のみ、自分の通知先を管理できる。COHOST / EDITORに売上・口座・他人の個人宛先の管理権限は与えない。「確認のメールを送る」で `host_notification_address_confirmations` に依頼とoutboxの `host.mail.address_confirmation` を積み、メール job が一度きりのtoken（32 byte、SHA-256だけを保存）を含む確認リンクを送る。リンクを開いて「このアドレスに切り替える」を押すと切り替わる（ページを開くだけでは変わらない）。依頼から24時間・1回だけ（ホスト登録がつくる最初の依頼も、設定からの変更も同じ `HOST_NOTIFICATION_ADDRESS_LIMITS.confirmationMinutes`。#890）。新しい依頼・「取り消す」・「ログインのメールに戻す」で前の依頼は使えなくなる。1時間に5回まで。
- **何を送るか**：push と同じ中身（[host-pwa.md](host-pwa.md) の通知 job）。題は push の題と体験・日時（「GetYourGuide で新しい予約：{体験} 11/14（土）10:00」）、本文は予約サイト（OTA のとき）・体験・日時（変更は前 → 後）・予約者の名前（OTA のときだけ）・人数と、push と同じ `/host` のリンク。OTA の予約は「取消・返金・予約者とのやりとりは {OTA} で行ってください」。予約者の連絡先・金額・外部 ID は載せない。日時変更メールには旧日時・新日時を含めるが、予約者の氏名・連絡先・金額は載せない。日本語で、画像・計測・外部の読み込みは無い（予約者へのメールと同じ作り）。
- **宛先**：push と同じ人。このサイトの予約は提供者の OWNER、OTA の予約は商品の OWNER と担当の運営者（`productRecipients` と同じ規則）。予約・台帳の transaction で、宛先がある人ごとに outbox に 1 行（`host.mail.*`、payload は push と同じ事実とrecipient key。予約者の名前は入れない）を積み、送るときに、その人がまだ宛先か（OWNER のまま、grant が有効）と、今の宛先（確認済みの選択アドレス、既存login copyがあればそれ）を読み直す。OTA の予約者の名前は、送るときに `external_reservation_guests` から読む（消去済みなら載せない）。
- **設定 › 通知（#109）**：push と同じ判定（`hostNotificationAllowed`）。新しい予約・取消・予約者による日時変更はどちらも止められない種類。
- **送り方**：メール job（`POST /internal/experience-jobs/v1/drain`）の段 `hostAddressConfirmations`・`hostBookingMails`。1 件ずつ取り、失敗は予約者へのメールと同じ（一時的な失敗は 2・4・8…60 分あとに送り直し、8 回で諦める。恒久的な失敗は閉じる）。24 時間より古い行は送らずに閉じる（push と同じ）。flag が off の間は段も off で、行は残る。
- **消す**：段 `hostAddressPurge`（flag と関係なく動く）が、有効な membership も期限内の grant も無くなった人の宛先と依頼を消す。依頼は 1 日で消す。
- **flag と配備**：`EXPERIENCE_HOST_MAIL_ENABLED`（既定 OFF、`HOST_CONSOLE_ENABLED` とメールが要る。[production-deploy.md](production-deploy.md) の「機能のフラグ」）。`0038` を新しいコードより先に適用する。runtime role に `host_notification_addresses`・`host_notification_address_confirmations` の INSERT・UPDATE・DELETE（`scripts/gcp/experience-db-grants.mjs`）。新しい Secret は無い。

## ホストの画面（第8段）

ここで受けた予約は、提供者の OWNER が `/host/bookings`（予約）と `/host/bookings/session`（この回）で読む。開催は予約の「これから」に、確認が必要なもの→今日→明日→これからの順で出す。画面から予約を変える操作は、全額返金での取消（予約 1 件と、この回の中止。第7段、下の「取消と返金（第7段）」）だけで、予約者とのメッセージ（6b）は「メッセージ」で読み書きする（下の「予約ごとのメッセージ（第6段の続き）」）。

- **誰が**：NIHO がそのアカウントを提供者の OWNER と言い、experience DB にも現役の OWNER membership があり、NIHO の役割の上限で下げられていないこと（予約前の質問・設定 › 通知と同じ規則、ADR 0002）。商品限定運営者は対象外。EDITOR には今までどおり予約の画面が無い（404）。サブホスト（COHOST）など OWNER 以外は今までの画面（準備中、または NIHO の予約）のまま。
- **出す予約**：確定（`CONFIRMED`）・確認待ち（`PAYMENT_REVIEW`、仮押さえの解放のあとに届いた支払い。席は無い）・取消済み（`CANCELLED`）。仮押さえ（`HOLD`）と放棄された仮押さえ（`EXPIRED`）は予約ではないので出さない。
- **1 件ごとに出すもの**：体験、開催の日付と開始・終了の時刻（予約の occurrence snapshot。予約のある回はホストが動かせないので、今の回と同じ）、大人と子どもの人数、状態、予約者の名前と言語、申込メモ、予約の質問への回答、合計・内訳・取消条件（予約の pricing snapshot から）、申込・支払い・取消の時刻（時系列）。申込経路は「体験サイト」、ホストのサイトの予約ウィジェットからの予約は「自分のサイト（埋め込み）」（埋め込み先のオリジンは出さない）。料金は「料金・精算状況」の面（#84、[fee-summary.md](fee-summary.md) の「このサイトで受けた予約」）：受付時のサポートの ON/OFF と率（決済費用込み）、予約者の支払い・NIHO の手数料・受取額（すべて snapshot から）と、返金があれば返金（完了・処理中）・手数料の返還・返金後の受取額。
- **出さないもの**：予約者のメールアドレス（store が選ばない。連絡は NIHO 経由、第6段からはメッセージ）。電話は store が予約 1 件ごとに返すが、出すのは「この回」だけ（NIHO の予約と同じ。owner 決定 2026-10-22・#103 の 5）。予約の一覧・詳細・ホーム・通知には渡さない。ホームが読む回の一覧（`listGuestSessionsForHost`）は人数だけで、名前も連絡先も持たない。
- **質問の文面**：予約は回答（質問 ID と文・選択肢 ID）だけを持ち、質問の文面は持たない。画面は今の販売条件の文面を出す。予約のあとで文面を変えると新しい文面が出て、販売条件から外した質問・選択肢は「（削除された質問）」「（削除された選択肢）」になる（予約に文面を写すには migration が要るので、この段では見送った）。
- **消去済み**：保存期間（体験の 1 年後）を過ぎて予約者の情報を消した予約は、名前の代わりに「保存期間を過ぎたため表示できません」と出し、メモと回答は出さない。金額・人数・日時は残る。
- **画面の形**：
  - Experience予約の一覧・詳細・開催回・予約操作はExperience Store/APIが正本。NIHO旧予約APIや旧Checkoutには接続せず、エラー時も旧予約へfallbackしない。
  - OTA予約は有効時のみ読み取り専用でExperience予約と並べる。取消・返金・予約者との連絡は各OTA側で行う。
  - 合成データの画面確認は `?mock=site-bookings` を使う。予約一覧のExperienceシナリオは `e2e/host-bookings.spec.ts` に置く。
- **一覧の読み方**：`GuestBookingRepository.listGuestBookingsForHost(actor, { from, cursor, limit })` は、開始が `from`（画面は日本時間の今日の 0 時）以後の予約を近い順に、続けてそれより前の予約を新しい順に返す（keyset。cursor は最初のページの `from` を保つ）。画面は 100 件ずつ読み、残りは「続きを見る」。`?booking=` が最初のページに無ければ `getGuestBookingForHost` で足し、ほかの提供者の予約・仮押さえ・無い ID は 404。どれも provider で絞り、membership を確かめる。並べ替えは開始時刻の式で、提供者ごとの予約の数が小さいうちは index を足さない。読むだけなので runtime role の権限は増えない。
- **回**：ホーム・予約の一覧の見出し・「この回」の URL（`?date=&start=&experience=&offer=`）は、同じ回を予約の occurrence snapshot の日付・開始時刻・体験・開催ルール（offer）で決める。予約の前にホストが動かした回は動かした後の日時。occurrence ID で決めないのは、今までの見出しと URL がこの形で、確認待ち・取消済みの予約しか無い回は動かせる（`#assertOccurrenceHasNoReservations`）ため、同じ occurrence に違う日時の予約が並びうるから。
- **ホーム**：「今日の開催」「明日の開催」「これからの開催」に、ここで受けた予約のある回を入れる（今日・明日はすべて、その後は 3 回。行は「この回」へ）。人数は確定（`CONFIRMED`）と確認待ち（`PAYMENT_REVIEW`。支払いは届いたが席は無く、来るかもしれない）の大人と子どもの合計で、取消済みは数えない。定員は出さない（「4名」。予約の画面と同じく、予約は受けた時点の定員しか持たない）。今日の行は開始前・開催中・終了の 1 語だけ（出欠を記録しないので「出欠が未記録」は出さない）。食べものの集計は出さない（ここの予約は食べものを体験の質問の回答でしか持たず、回答は「この回」に出る）。
  - 「次にすること」には、確認待ちの予約がある回ごとに確認待ちのピルと「確認待ちの支払いがあります」（「11/4（水）10:00 · 体験 · 1 件 · 席は確保されていません」）と「この回を見る」。画面から片付ける操作は無い（NIHO サポートが扱う）ので、アプリのバッジ（承認待ちと返信待ち）には数えない。
  - 読めなかったときは、ほかをそのまま出し、上に「このサイトで受けた予約を読み込めませんでした。開催と次にすることに出ていない予約があるかもしれません。」（warn の帯）。
- **この回**：ここで受けた予約のある回は、今までの「準備中」の代わりに予約者の一覧になる（上に「このサイトで受けた予約です」）。参加者は確定と確認待ち（確認待ちのピルと「仮押さえの期限のあとに支払いが届きました。席は確保されていません」）で、取消済みは出さない（NIHO の「この回」と同じ）。1 人ごとに名前・大人と子どもの人数・言語・電話（`tel:` のリンク。無ければ出さない）・申込メモ・質問への回答。消去済みは名前の代わりに「保存期間を過ぎたため表示できません」で、電話・メモ・回答は出さない。上の面は時間・「参加 4 名」（ホームと同じく確定と確認待ちの人数。確認待ちがあれば warn で「うち確認待ち 1 名（席は確保されていません）」）・開始前／開催中／終了。集合場所・食べものの集計は出さない（experience DB に集合場所が無く、食べものの希望は質問への回答の中だけ。参加の条件の項目は #285 スライス 10）。出欠と定員は `EXPERIENCE_HOST_ATTENDANCE_ENABLED` のときだけ（下の「出欠（#107）」）。予約ページが開いているとき（6b）は、1 人ごとの「メッセージ」と「参加者に連絡する」がその予約のスレッドへ行く（下の「予約ごとのメッセージ（第6段の続き）」）。開始前で確定した予約があれば「この回を中止する（全員に全額返金）」（第7段）、下に全額返金と NIHO サポートへの案内。中止のあとは、取り消した予約の行に取消済みのピルと「11/4 に取消（ホスト · 雨・荒天）」「¥7,500 を返金中（Stripe の処理待ち）」／「返金済み」／「返金に失敗しました。NIHO サポートが対応します」（予約の詳細と同じ文）を出し、予約ごとの成否が分かる。ほかの提供者の回と、ここの予約の無い回は 404。読めなければ「参加者を読み込めませんでした」。
  - **出欠（#107）**：`EXPERIENCE_HOST_ATTENDANCE_ENABLED`（予約の flag も要る）のときだけ。確定した予約の行ごとに「来た」「来なかった」（44px のトグル。未記録はどちらも押されていない）。開始前は押せず「出欠は開始後に付けられます」。開始後は押すたびに 1 件ずつ experience DB（`0033` の `booking_attendance`、予約 1 件に 1 行で最後の記録と記録した NIHO user ID）へ送り、保存した値を出す（送っている間はその行のボタンを止めて「記録しています…」）。開始は予約の occurrence snapshot の開始時刻で、DB の時計で決める（ブラウザの時計では開かない）。終了後も直せる。取消済み・確認待ちには付けない。失敗したら前の値のまま「〇〇 さん: 出欠を記録できませんでした…」（開始前・取消済みはその理由）。上の面に「出欠 来た 1 件 · 来なかった 0 件 · 未記録 1 件」（開始後）と、人数に「定員 8」（予約の回の、今の `schedule_occurrences` の定員。予約が 2 つ以上の回にまたがるときは出さない）。読めなければ画面ごと「参加者を読み込めませんでした」（未記録と見誤って付け直さないため）。「来なかった」のときの「お礼とレビュー依頼は届きません」は、ここで受けた予約にはまだお礼・レビュー依頼のメールが無いので出さない（そのメールを作るときに `NO_SHOW` を除く）。mock mode の出欠は今までどおりこの画面の中だけで変わり、何も送らない。flag が off のときと `0033` の適用前は、出欠と定員を読まない（予約・この回は今までどおり）。
- **予約の表示元**：ホスト予約画面の正本はExperience Storeである。Experience予約の一覧・詳細・開催回はExperience APIを使う。OTA予約は有効時のみ読み取り専用で並べる。NIHO旧予約APIは呼ばず、予約データを取り込まず、エラー時のfallbackにも使わない。
- **回の読み方**：`listGuestSessionsForHost(actor, { from, to, limit })` は、開始が `from`（画面は日本時間の今日の 0 時）以後で `to` より前の回を近い順に返す（回ごとに 1 行。体験名・日時・人数・件数・確認待ちの件数）。予約画面は 100 回まで読む。`listGuestBookingsForSession(actor, { productId, offerId, localDate, localStartTime })` は 1 つの回の予約（確定・確認待ち・取消済み。電話を含む）を申込順に返す。どちらも provider で絞り、membership を確かめる（OWNER だけ）。読むだけで、index も runtime role の権限も足さない。

## 取消と返金（第7段）

オーナー決定（2026-10-27）：予約者の取消は体験サイトの予約ページで完結する。ADR 0002 により、返金と取引台帳の正本は experience。取消の条件は予約時に固定した snapshot（`pricingSnapshot.cancellationPolicy` と開催回の開始時刻）で、後から販売条件を変えても変わらない。

**だれが何をできるか**

| だれ | できること | 返金 |
| --- | --- | --- |
| 予約者（予約ページのセッション、第6段） | 無料取消の期限（開始の 24／48 時間前）までは「Cancel and get a full refund」。期限のあとと `NONE` は「Ask to cancel」（NIHO サポートへの依頼。予約は確定のまま。1 予約 1 回で、お断りのあとは頼み直せない）。体験が終わったあとは何もできない | 期限まで：全額。期限のあと：自動の返金なし（サポートが決める） |
| 提供者の OWNER（予約・この回） | 確定した予約 1 件、または 1 回の確定した予約すべて（この回を中止。その回は新しい予約を受け付けなくなる。開始前だけ）。理由は決まった一覧から必ず選び、メモは任意で予約者には届かない | 常に全額（ホストの判断） |
| NIHO サポート（Admin の「予約」） | 確定した予約の取消（予約番号）、「Ask to cancel」の承認・お断り（言葉は予約者にメール）、確認待ち（`PAYMENT_REVIEW`）の解決、返金の送り直し・手作業で済んだ返金を閉じる | 全額、または入力した額の一部。確認待ちは受け取った額の全額 |

合計0円の予約は返金するお金がないため、予約者は体験終了前ならいつでも取消できる。席は戻り、予約者とホストへ通常の取消通知を送るが、`booking_refunds` と決済台帳には行を作らない。ホスト・サポートによる取消も同じく返金なし。

OWNER は予約の画面と同じ二重の確認（NIHO が OWNER と言い、experience DB にも現役の OWNER membership）。EDITOR・サブホスト・商品限定運営者は取り消せない。確認待ちはサポートだけが扱う（ホストからは取り消せない）。

- **状態**：確定（`CONFIRMED`）または確認待ち（`PAYMENT_REVIEW`）→ `CANCELLED`（`cancelled_at`、`cancelled_by` GUEST／HOST／SUPPORT、`cancellation_reason` は決まった一覧、`cancellation_note` はホストかサポートのメモ）。返金は `booking_refunds` の 1 行で、`REQUESTED`（Stripe がまだ受けていない）→ `PENDING`（受けたが処理中）→ `SUCCEEDED`／`FAILED`。前にだけ進む（成功のあとの失敗だけは `FAILED` へ）。取消で席は在庫に戻る（保存済みの在庫は確定だけを数える。開催回の再計算を積む）。この回の中止は、その回の販売状態も `CLOSED` にする。
- **返金の額と手数料**（[api-contract.md](api-contract.md) §9.2「全額キャンセル・返金で戻らない Stripe 決済費用は NIHO 負担」）：
  - 返金は販売者の Connect 口座で、予約の PaymentIntent（`stripe_payment_ref`）に対して行う（Direct charge）。額は台帳の入金（`PAYMENT_CAPTURED`）から取り、snapshot の合計からは取らない（確認待ちは違う額で払われることがある）。
  - **全額返金**は `refund_application_fee: true`。NIHO の手数料も戻し、戻った売上にホストが手数料を払わない。戻らない Stripe の決済費用は NIHO の負担。
  - **一部返金**も `refund_application_fee: true`。サポートが額を入れ、Stripe が NIHO の手数料を返金額に比例して戻す（オーナー決定 2026-10-31、#285。手数料は実際に残った金額にだけかかる）。全額返金は「まだ何も返していない予約の全額」だけで、一部返金のあとの残りも一部返金で返す。
- **Stripe とのやりとり**：取消のトランザクションで返金の行を `REQUESTED` で作り、コミットのあとで Stripe に送る（store は Stripe を呼ばない）。送る前に、その PaymentIntent の返金を販売者の口座で一覧して metadata の返金 ID で探し、無ければ作る（冪等キーは `experience-refund:{返金 ID}`、metadata は `source`・`booking_id`・`refund_id` の 3 つ）。Stripe の冪等キーが切れたあとに送り直しても二重に返金しない。Stripe が受けたら（`pending` でも）台帳に `REFUND`（負の額、`refund:{返金 ID}`）を 1 回だけ記入する。`succeeded` と答えたときだけ `SUCCEEDED` にし、`pending` は webhook を待つ（API の答えだけで返金済みにしない）。恒久的に断られた（4xx）返金は `FAILED`。通信の失敗・Stripe の 5xx・制限は `REQUESTED` のまま残る（同じコマンドの再送か、サポートの「もう一度送る」で送り直す）。
- **返金の自動再送**（7b、`0031`）：取消は返金の行を先にコミットして Stripe へはそのあとで送るので、Stripe に届かなかった送信（Stripe の障害、コミットと送信の間でプロセスが止まる）は、予約者に「返金を始めた」と伝えたあとも `REQUESTED` のまま残る。メール job の段 ③'が、これを自動で送り直す。
  - **対象**：`REQUESTED`（Stripe が受けていない）の返金だけ。`PENDING`・`SUCCEEDED`・`FAILED` は送らない。送る処理は取消のときと同じで（`sendRefunds`：返金 ID で Stripe を探し、無ければ冪等キー `experience-refund:{返金 ID}` で作る）、二重に返金しない。
  - **猶予と排他**：返金を頼んでから 120 秒は取らない（その依頼自身の送信が先）。取るときは 1 件ずつ、`FOR UPDATE SKIP LOCKED` で取って 120 秒のリース（`send_claimed_at`）を持つので、2 つの実行が同じ返金を同時に送らない。サポートの「もう一度送る」も同じリースを取る：job が送っている最中は送るものが無く（画面は「ちょうど自動の再送が進めています」）、サポートが取った直後は job が待つ。取ったことは自動の試行に数えない。
  - **間隔と上限**：取るたびに `send_attempts` を 1 増やす。次に取れるのは、前に取った時刻から 2 分、4 分、8 分…（最大 60 分、リースが下限）あと。**8 回**取ったあとは job は送らず、サポートに残す。8 回で約 3 時間。
  - **サポートに見えるもの**：上限に達した返金も `REQUESTED` のままなので、サポートの「予約」の要対応に今までどおり出る（Stripe が 10 分以上受けていない返金）。サポートは「もう一度送る」でいつでも送れる（上限のあとも）。送れば、Stripe の 4xx は `FAILED`、受ければ `PENDING` 以降になり、job は二度と送らない。
  - **止まるとき**：`EXPERIENCE_GUEST_BOOKING_ENABLED` が off、または `EXPERIENCE_STRIPE_PLATFORM_SECRET_KEY` が無いと段 ③'は動かない（応答は `bookingRefunds: { off: true }`）。応答とログは件数（`claimed`・`sent`・`failed`・`retried`）だけで、返金・予約・金額・口座は出さない。Stripe に届かなければその段は止まり、残りは次の回へ。Stripe の呼び出しは SDK の既定の待ち時間（80 秒）で、リースより長くなりうる。そのときは別の実行が同じ返金を取りうるが、冪等キーで二重には返金しない。
- **webhook**：`refund.created`・`refund.updated`・`refund.failed` を、支払いと同じ endpoint・署名・口座の確認と、metadata の厳密な確認で受ける（`verifyDirectCheckoutWebhook` が返金も返す）。`applyRefundEvent` は口座が予約の販売者で、PaymentIntent・額・通貨が返金の行と同じときだけ受け、返金を前にだけ進める（成功のあとに古い `pending` が届いても戻さない。成功のあとの失敗は `FAILED` にし、台帳に打ち消しの `ADJUSTMENT`（`refund-reversal:{返金 ID}`、正の額）を記入する）。各イベントは `stripe_webhook_events` に 1 回だけ記録する（`REFUND_PENDING`・`REFUNDED`・`REFUND_FAILED`、何も変えなければ `IGNORED`。`0030` で 3 値を足した）。`charge.refunded` は受けない（その charge にはこのサービスの metadata が無く、今の API 版では返金の一覧も含まない）。このサービスの metadata の無い返金（Dashboard や NIHO が作ったもの）は 204 で何もしない。行が無い・口座や額が違うときは 503（Stripe が送り直す）、形の誤りは 400。
- **冪等と同時実行**：画面は操作ごとに UUID のコマンド ID を送る（`booking_cancellation_commands`）。同じコマンドは最初の結果を返し、Stripe がまだ受けていない返金を送り直す。同じ ID で中身が違えば拒む（経路は 409）。取消済みの予約への別のコマンドは何も変えず `NOT_CANCELLABLE` を返す。提供者の在庫ロックの下で予約の行をロックし、返金できる残り（入金 − 失敗していない返金）を数える。DB の部分一意 index で、失敗していない全額返金は 1 予約に 1 つ。
- **予約者の画面**（`/bookings/{id}`、英語）：確定した予約に「Cancel」の欄。無料取消の期限までは期限を日本時間で書き（「You can cancel for free until Thu 12 Nov, 10:00 Japan time. We'll refund ¥7,500 in full …」）、「Cancel and get a full refund」→ 確認 → 送る。期限のあとは「Ask to cancel」→ 確認（「Your booking stays confirmed until support replies」）→ 送る。`POST /api/public/bookings/cancel`（`{ publicBookingId, commandId, choice, shownDeadlineUtc }`、same-origin、その予約の cookie のセッション）。画面が示した期限を送り、サーバーはトランザクションの中で予約・条件・期限を読み直す。違えば何も変えずに `CHANGED` を返し、画面は「This booking's cancellation options have changed」と今の選択肢を出す。答えが届かなければ同じコマンド ID で送り直せる（二重に取り消さない）。取消のあとは返金の状態をそのまま出す（向かっている・日時つきで済んだ・失敗してサポートから連絡する）。されていない返金を出さない。依頼のあとは「NIHO support will reply by email. Your booking stays confirmed until then.」、お断りのあとはサポートの言葉。セッションの無い・ほかの予約の cookie は、ページと同じ中立の 404。
- **ホストの画面**：予約の詳細に「取り消して全額を返金する」（取消理由とメモのダイアログ。理由は「ホストの都合・雨・荒天・急病・けが・予約者からの依頼・その他」）と「一部だけの返金や返金の相談は NIHO サポートへ」。取消済みは「11/4 に取消（ホスト · 雨・荒天）」「¥7,500 を返金済み／返金中（Stripe の処理待ち）／返金に失敗しました。NIHO サポートが対応します」とメモ、時系列に「取消（ホスト）」。予約者の依頼中は「予約者が NIHO サポートに取消を依頼しています（無料取消の期限後）」。この回は開始前で確定した予約があるときだけ「この回を中止する（全員に全額返金）」（理由は「予約者からの依頼」を除いた一覧）。どちらも server action で store のコマンドを送り、store が今の予約を返す。
- **サポートの画面**：Admin の「予約」（`/admin/site-bookings`、BFF は `/admin/api/site-bookings`）。Admin の HTTP ログイン（NIHO が専用 client と現在の ADMIN を毎回確認する `loadAdminHttpSession`）と、POST は Admin origin の same-origin だけ。store は操作した Admin の NIHO user ID を記録する。出すもの：開いている取消の依頼、確認待ちの支払い（受け取った額）、返金の要対応（Stripe が 10 分以上受けていない、7 日以上処理中のまま、失敗して閉じていない）。予約者の名前だけを出し、アドレスは出さない（返事は確認メールのスレッドで）。画面は「一覧 ＋ 開いた予約」で、一覧の切替は 要対応（承認待ちの申込・取消の依頼・確認待ちの支払い・返金）／すべて（サポートONの予約）／通知／精算。取消・返金などの操作は開いた予約の中のボタンから、確認はダイアログで行う。予約番号は画面上の検索の 1 つで開き、サポートONの予約に無い番号でも、その番号の取消はできる。`EXPERIENCE_GUEST_BOOKING_ENABLED` と HTTP の Admin の両方が要る（mock mode・合成 Admin では開かない）。
  - **サポートONの予約**（#121/#128、BFF は `GET /admin/api/site-bookings/bookings?cursor=|publicBookingId=`）：要対応に載らない予約も、担当・内部メモ・予約者への連絡・操作履歴を開ける。対象は支払い済み（確定・確認待ち・取消済み）で、**予約時の snapshot** の `platformFee` が現行のサポートON同意（`supportEnabled=true`、15%、同意版あり、合意 revision が正の整数）を持つものだけ（`BookingCancellations.supportEnabledBookings`、判定は `supportEligible` と同じ）。ホストの現在の設定は見ないので、後の設定変更は旧予約に及ばず、OFF・旧同意・不整合の予約は出ない。新しい順に 50 件ずつ（すべての切替の「もっと見る」）、検索で予約番号から 1 件を開ける。確定の予約は開いた予約の「この予約を取り消す」で、番号だけで開いた予約の取消と同じ 2 段階確認（最新の状態と金額を確認→実行）と同じ操作ロックを通る。
  - E2E 用の合成プレビュー `ADMIN_SITE_BOOKINGS_PREVIEW_ENABLED=true`（mock mode と `ADMIN_SUPPORT_CONSOLE_ENABLED` のときだけ、HTTP では無視）：この画面を合成 fixture（`apps/web/src/admin/site-bookings-preview.ts`）で描き、API は Playwright がブラウザで stub する（`e2e/admin-site-bookings.spec.ts`、360px・320px・PC）。
- **通知**：予約者へのメール（メール job の段 ②'、`booking.cancelled`・`booking.refunded`・`booking.cancellation_declined`・`booking.changed`・`booking.payment_review_notice`、重複キーで各 1 回、8 回まで送り直す）：支払いの確認中（#885）は、支払いが「確認中」に入る処理の中で、予約ごとの重複キー `guest-mail:payment-review:<予約>` の1行だけを積み、お支払いは受け取っていて席を確認中であることを伝える（NIHO が返金できる販売は「確認できなければ全額返金」、独立販売は返金を約束せず「結果はメールで」。送る時点で確認中でなければ送らない。旧 `booking.payment_review_required` の行は読まない）。取消（だれが、決まった理由の英語、始めた返金の額。ホストのメモは送らない）、返金が済んだ（Stripe の成功のときだけ）、依頼へのお断り（サポートの言葉）。予約ページが開いていれば新しい grant のリンクを入れる。送る時点で中身を読み直し、成功しなかった返金のお知らせは送らない。ホストへの push `CANCELLATION`（設定 › 通知で止められない種類、`host.notify.cancellation`）は、予約者かサポートが確定した予約を取り消したときだけ（ホスト自身の取消と、確認待ちの解決では送らない）。タップで予約の画面のその予約。
- **保存期間**：返金が済んでいない予約と開いている依頼の予約は、予約者の情報を消さない（上の「予約者へのメール」）。
- **サポートが手で行うこと**：
  - 「予約」の要対応の切替を毎日見る。Stripe が受けていない返金は、自動の再送（約 3 時間・8 回）が尽きたものだけ「もう一度送る」（それまでは job が送る）、失敗した返金は「もう一度返金する」（新しい返金）か、別の方法で済ませたら「手作業で済ませた」とメモを残して閉じる。7 日以上処理中の返金は Stripe の Dashboard（販売者の口座）で確かめる。
  - 「Ask to cancel」に答える（承認なら全額か一部、お断りなら英語の言葉）。一部返金の額を決める（NIHO の手数料は戻らない）。
  - 返金を Stripe の Dashboard で直接しない（このサービスの metadata が無く、台帳と予約に記録されない）。した場合は別に記録する。
  - 異議申し立て（dispute）はまだ扱わない。
- **配備時の作業（この PR では行わない）**：先に `0030`（7b の自動再送は `0031`。列を足すだけで、順序の制約はなく、新しい版より先でよい）を適用する（追加だけで、今の書き手は新しい列と表を読まず、今の outcome は広げた CHECK に入るので、新しい版より先に適用してよい）。体験の Connect webhook の endpoint に `refund.created`・`refund.updated`・`refund.failed` を足す（未設定なら、API が `succeeded` と答えた返金は記録されるが、`pending` の返金は `PENDING` のまま残り、7 日でサポートの一覧に出る）。runtime role に `booking_cancellation_commands` の INSERT、`booking_refunds`・`booking_cancellation_requests` の INSERT・UPDATE（`scripts/gcp/experience-db-grants.mjs`。`schedule_occurrence_sales_states` と `payment_ledger_entries` は今までの権限で足りる）。新しい設定は無い（Stripe の秘密鍵は checkout と同じ。メール job も同じ鍵を読む。無ければ自動の再送だけが止まる）。

## 予約の日時変更（#720）

オーナー決定（2026-11-28、[#720](https://github.com/niho-life/niho-experience/issues/720)）：予約者は予約ページ（第6段のセッション。ログイン不要）から、**同じ体験・同じ offer（`occurrence_snapshot.ruleId`）の別の回へ、同じ人数・同じ金額のまま**日時を変更できる。第1のPRで予約者の変更を、第2のPRで商品の許可設定とホスト・Adminサポートの変更履歴を実装した。本番での有効化は別途行う。

- **flag**：`EXPERIENCE_GUEST_BOOKING_CHANGE_ENABLED`（既定 `false`、http mode だけ）。予約ページの 2 つの flag（`EXPERIENCE_GUEST_BOOKING_ENABLED` と `EXPERIENCE_GUEST_MAIL_ENABLED`）も要る。off の間は「Change date」を出さず、2 本の経路は 404。flag が off でも、予約時に `guestChange` を snapshot に固定すること（下）は動く（後から on にしたとき、それまでの予約も変えられるように）。
- **予約時に固定するもの**：取消条件が `FREE_UNTIL_24H` または `FREE_UNTIL_48H`（無料取消の期限があるもの）で、商品の許可が ON のとき、`pricing_snapshot.guestChange = { allowed: true, maxChanges: 2 }` を予約の作成（`startGuestBooking`）で固定する。商品の許可は `product_guest_change_settings`（`provider_id, product_id, allowed`。**行が無ければ ON**）。`guestChange` の無い予約（この版より前の予約、`NONE`・独自の取消条件、許可が OFF の商品）は予約者が変更できない（遡及しない）。
- **ホストの許可設定**：体験の編集 › 料金と予約 › 取消条件の「予約者の日時変更を許可」で、OWNER が商品ごとに切り替えられる。読取・更新は `GET / PUT /host/api/products/{productId}/guest-change-settings`（`{ allowed: boolean }`、複数の提供者を管理するときは `?providerId=`、PUT は same-origin）。保存した値は今後の予約に適用する。予約者向け機能の flag が OFF の間も、OWNER は設定できる。
- **変更できる予約**（サーバーが予約の行ロックの下で判定し、画面の表示は信用しない。満たさなければ何も変えず `NOT_CHANGEABLE`）：
  1. 確定（`CONFIRMED`）。承認後決済（`acceptanceMode = APPROVAL`）、NIHO の完全代行（`MANAGED_20`）、NIHOサポート15%（`NIHO_SUPPORT_15`）は予約者による変更の対象外。
  2. `guestChange` が固定されている。
  3. 今（DB の `clock_timestamp()`）が、今の回の無料取消の期限より前（開始前）。
  4. 変更の回数（`booking_changes` の行数）が `maxChanges`（2）未満。
  5. 開いている取消の依頼（`OPEN`）が無く、返金の行（`booking_refunds`）が 1 つも無い。
  6. 共有在庫の占有（`booking_resource_occupancies`）を持たない（下の「共有在庫とOTA」）。
  7. 前日の集合案内のメール（`booking.meeting_guide_day_before`）が、送信済み・メール job が取って送信中（`attempts > 0`）・送る時刻が来ている、のどれでもない（行が無ければそのまま進める）。job は取った時点の内容で送るので、これらは旧日程の案内が出てしまう。変更の中でこの行を `FOR UPDATE` で押さえてから動かす。
- **移し先**：同じ商品・同じ offer の別の回。日付は `YYYY-MM-DD`（日本時間。公開の残席照会と checkout の `occurrenceDate` と同じ。今日から 89 日後まで）。checkout と同じく、その日に offer の回がちょうど 1 つで重なりが無く、商品が今も販売中であること。回の materialize と評価は checkout と同じ（`materializeAndLockOccurrence`・`evaluateStoredInventory`、予約の人数で）。満席なら `FULL`、締切・休止・販売停止などは `NOT_CHANGEABLE`。今の回と同じ回は不可。**移し先でも無料取消の期限がまだ先**であること（過ぎていれば、画面が示した選択肢がもう無いので `CHANGED`）。合計 0 円の予約・埋め込み（`/embed`）で受けた予約も対象。
- **処理**（1 トランザクション。取消と同じ形）：提供者の在庫ロック → セッションの再確認 → コマンドの冪等（`booking_change_commands`、actor は GUEST、action は `GUEST_CHANGE`）→ 予約の行ロック → 上の判定 → 移し先の評価。画面が示した値（今の開始・新しい開始・新しい無料取消の期限）を送り、サーバーが読み直した値と違えば何も変えず `CHANGED`。変えるときは：
  - `bookings` の `occurrence_id` と `occurrence_snapshot` だけを新しい回へ（snapshot は予約作成と同じ形・同じキー。受付時刻 `acceptedAtUtc` は元のまま）。席は旧回から新回へ移る（保存済みの在庫は予約の回で数える）。`pricing_snapshot`・`seller_snapshot`・`stripe_payment_ref`・決済台帳・返金には触れない（Stripe を呼ばない）。
  - `booking_changes` に 1 行（旧・新の回 ID と snapshot、何回目か、コマンド、`changed_by = GUEST`、時刻。個人情報は入れない）。
  - 旧回と新回のカレンダーの再計算（cause `booking_changed`）。
  - 予約者へのメール（`booking.changed`、重複キー `guest-mail:changed:<変更 ID>`、payload は予約番号と変更 ID だけ）。メール job の段 ②'（`claimBookingNotices`）が送る時点で予約と変更を読み、旧→新の日時、金額は変わらないこと、新しい無料取消の期限、予約ページへの新しい grant のリンクを日英で書く。後の変更で上書きされた変更・取り消された予約のメールは送らない。
  - ホストへの push（`host.notify.booking_changed`）とメール（`host.mail.booking_changed`）を、予約更新と同じ transaction で積む。変更 ID ごとに冪等。設定 › 通知の「新しい予約・申込」として数える（止められない種類）。メールは既存の確認済みOWNER宛先と `EXPERIENCE_HOST_MAIL_ENABLED` に従い、独立したメールoutboxの再試行で送る。中身は最小（体験名・新旧の開始・人数・予約番号）。氏名・連絡先・金額は含めない。タップで予約の画面のその予約。
  - 前日の集合案内のメール（上で押さえた行）の送る時刻を、新しい開始の 24 時間前（過ぎていれば今）へ。
  - この予約の有効なセッションの絶対期限（`absolute_expires_at`）を、新しい終了の 30 日後まで延ばす（短くはしない）。無操作 30 日で切れる期限（`idle_expires_at`）は、使うたびに延びる今までの動きのままで、開催日とは関係しない。
  - Google の予約カレンダー（#238）は、書いた時刻と予約の snapshot の時刻を比べて書き直す設計なので、追加の作業は無い（テストで確かめた）。
- **冪等と同時実行**：同じコマンド ID・同じ入力は最初の結果（`repeated: true`。結果 `OK`／`CHANGED`／`FULL`／`NOT_CHANGEABLE` はコマンドに保存）。同じ ID で入力が違えば拒む（経路は 409）。fingerprint は入力だけ（`GUEST_CHANGE`、予約番号、`toDate`、画面が示した 3 つの値）から作る（移したあとの再送でも同じコマンドと分かるように。#720 の設計の「旧・新の回 ID を含める」から変えた）。最後の席に 2 つの予約が同時に移ろうとしても、提供者の在庫ロックで順に評価し、1 つだけが移る。
- **store の不変条件とトリガーの例外**（`0094`）：`bookings` の snapshot の不変トリガー（`protect_booking_snapshots`）は、変更の経路がトランザクションローカルに設定する `experience.booking_move`（その予約の行 ID）と一致する行だけ、`occurrence_id` と `occurrence_snapshot` の変更を許す（新しい snapshot が新しい回 ID を名指すこと）。ほかの列（予約番号・提供者・商品・席数・冪等キー・仮押さえの期限・`pricing_snapshot`・`seller_snapshot`・作成時刻）は今までどおり不変で、設定の無い・ほかの予約 ID の更新は今までと同じ例外。`booking_changes` と `booking_change_commands` は追記専用（更新・削除はトリガーで拒む）。`booking_inventory_snapshots`（予約時の回の時刻と予約単位）は追記専用のまま、予約時の値を残す。
- **共有在庫とOTA**：共有在庫の占有を持つ予約・商品（`booking_resource_occupancies` は予約単位の追記専用で、予約だけ移すと旧回に占有が残り新回に無くなる。allocation の revision 化は後の段）とOTA予約は対象外。
- **ホストとAdminサポートの履歴**：ホストの予約詳細の「時系列」と、Adminサポートが既存の認可で参照できるサイト予約詳細の「日時変更履歴」に、予約ごとの `booking_changes` を変更順で表示する（例「日時変更（予約者）」、変更前後の開始日時、操作時刻）。履歴に氏名・連絡先・操作担当者のIDを含めない。独立販売はホスト、NIHOサポート15%は事務局が日時変更の相談に対応する（#507、#530）。
- **画面**（`/bookings/{id}`。日本語で申し込んだ予約は日本語）：変更できる確定の予約だけ、「Change date」の欄（取消の欄の前）。サーバーが `listChangeOptions` で変更できると判定したときだけ出す。押すと候補（同じ offer で人数分の空きがあり、新しい無料取消の期限が先の日付。日付・開始時刻・残席・新しい期限を日本時間で）を読み、1 つ選んで確認（「Your booking moves from {旧} to {新}. The price doesn't change. You can cancel for free until {新しい期限}.」）→ 送る。`OK` はページを読み直す。`CHANGED` は候補を読み直して今の候補を出す。`FULL` は「That date just filled up.」と候補を読み直す。`NOT_CHANGEABLE` はメッセージ欄でホストに相談する案内。コマンド ID は操作ごとの UUID で、答えが届かなければ同じ ID で送り直せる（二重に移らない）。
- **経路**（取消と同じ作り：flag、same-origin、予約の cookie のセッション、ログに入力を出さない）：`POST /api/public/bookings/change/options`（`{ publicBookingId }` → 200 `{ changeable, fromStartUtc?, changesUsed?, maxChanges?, options }`）と `POST /api/public/bookings/change`（`{ publicBookingId, commandId, toDate, shownFromStartUtc, shownToStartUtc, shownNewDeadlineUtc }` → 200 `{ outcome }`）。形の違う入力は 400、セッションが無ければ 404、同じコマンドの別の入力は 409、store の失敗は 503。
- **配備と有効化**：先に `0094_booking_changes.sql` を適用し、runtime role の `booking_changes`・`product_guest_change_settings` の SELECT、`booking_change_commands`・`booking_changes` の INSERT、`product_guest_change_settings` の INSERT・UPDATE を確認する（`scripts/gcp/experience-db-grants.mjs`）。stgで設定・履歴と予約者の変更を受け入れたあと、本番での利用開始を別途判断する。予約者向け flag の既定値は OFF。

## 既存NIHO商品とExperience新規商品の読み先

商品ごとにサーバーが決め（`apps/web/src/lib/guest-booking-source.ts`）、画面の部品へ渡す（`BookingSource`、`apps/web/src/lib/booking-source.ts`）。

| 商品 | 残席・申込 | 詳細ページ |
| --- | --- | --- |
| flag off、mock、またはここで売っていない | NIHO の API（`nihoWebOrigin`）。今までと同じ | NIHO の詳細のまま |
| ここで売る（`publicBookingTerms(slug)` が null でない） | このサイトの `/api/public/experiences/{slug}/availability`・`…/checkout`。POST は `referrerPolicy: "same-origin"`（経路が Origin を確かめる） | 下のとおり、販売を決める項目だけを experience DB から重ねる |
| 不明（experience DB が読めない） | 何も読まない。予約の入口を出さず、今ある「受付停止」の状態にする。NIHO へは戻さない（切り替えた商品は NIHO で売らないため） | NIHO の詳細のまま、`checkoutAvailable: false` |
| Experienceで新規作成・公開 | Experienceの `PublicBookingTerms` とavailability・checkout。slugが旧NIHOカタログと重なればExperienceを優先 | Experienceの公開snapshotをSSRし、その同じslugのmetadata・canonical・sitemapを出す |

- 一覧ページはNIHOの公開一覧とExperience公開商品を合流する。Experienceに公開snapshotがあるslugはNIHO側を隠す。販売条件が売買可能でないExperience商品は一覧に出さず、SSR詳細は出しても予約不可にする。Availabilityは既存の `sellableSlugs(slugs)` を使ってカードごとに読み先を選ぶ。
- Experience新規商品は`apps/web/src/lib/experience/site-publications.ts`から公開snapshotと販売条件を読み、本文・写真・seller・開催条件をSSRする。slugのcanonicalとmetadataはExperienceサイト自身が決め、sitemapも同じ公開slugを使う。NIHOの商品詳細を要求しない。slugが重なるとき、公開済みExperience商品がNIHO側の同じslugを置き換える。
- 詳細ページ（英語）のうち、本文がまだNIHOにある旧商品は、NIHOの詳細に次を重ねる（`apps/web/src/lib/guest-booking-terms.ts` の 1 か所）。
  - experience DB から：`offers`（ID・開始時刻・所要時間・定員・人数の上下限・大人と子どもの料金・予約の質問と fingerprint・取消条件）、`booking.consentVersion`（`EXPERIENCE_BOOKING_CONSENT_VERSION`）、`booking.checkoutAvailable: true`、`seller.displayName`。最初の残席は `listPublicAvailability`。
  - NIHO のまま：本文・写真・ホスト・集合場所などの内容、`booking.legalDocuments`（同意するのは NIHO のプラットフォーム規約）、`seller.legalNoticeUrl`。
- 旧NIHO商品の一覧カードはNIHOの価格・テーマ情報を使う。Experience新規商品のカードは公開販売条件の価格・人数・日程を使い、同じExperience availability APIを日付絞り込みに使う。
- 障害時の停止（`BOOKINGS_ENABLED=false`）は、どちらの商品でも予約の入口を隠す。

### 読み直し（QUESTIONS_CHANGED・PRICE_CHANGED・CONSENT_OUTDATED）

旧NIHO商品の予約入力でcheckoutが価格・質問・同意の更新を返すと、画面は`GET /api/public/experiences/{slug}/booking-terms`を読み直してから続ける。Experience新規商品のbooking画面はそのExperience snapshot／販売条件APIを再読するため、旧NIHO detail adapterを通らない。両方とも内部provider/product IDをbrowserへ渡さず、`no-store`である。

Experience新規商品の予約フォームは`PublicBookingTerms`の取消コードと数値条件をそのまま表示する。`CUSTOM`取消条件と`minimumChargeableParticipants`はlegacy NIHO detail型へ丸めず、表示金額をExperienceの課金計算と同じadult-price floorで計算する。最終金額、質問fingerprint、同意版、開催枠と残席はhold transactionで再検証される。

このlossless public terms projectionは `GET /api/public/experiences/{slug}/sale-terms`（`{ saleTerms }`）で読める。provider/product IDを含まず、`no-store`。`saleTerms.sellerDisclosureUrl` は NIHO が販売者の運営代行商品（`PLATFORM`）だけに付く。ホストが販売者の商品は付かず、販売者表示はこのサイトの `/experiences/{slug}/seller` を使う（[provider-seller-disclosure.md](provider-seller-disclosure.md)）。既存の `/booking-terms` は旧NIHO本文に販売条件を重ねる画面用なので、対応できない取消条件を返さない。

### 遷移先・CSP

- `checkoutUrl` の遷移は、ここで売る商品では Stripe Checkout と、このサイトの `/booking/return?type=instant|approval`（支払い済みの再送への応答）だけを許す（`createExperienceApiClient` の `thisSite`、`isAllowedCheckoutRedirect`）。NIHO の予約確認ページはここでは許さない。ほかの商品の許可は変えない。
- CSP の `connect-src` には元から `'self'` がある（変更なし）。

### 日本語のページ

日本語の予約入力は NIHO の `v1.2/ja` checkout で、まだこのサイトに無い（第10段）。ここで売る商品と「不明」の商品は、日本語の詳細・予約ページで既存の `booking.unavailableJa` の状態を出し、英語のページへのリンクを添える。日本語の残席・checkout は読まない。日本語のカードの「次の日程」はこのサイトの残席（言語によらない）を読む。日本語の詳細に出る料金・日程の要約は日本語 release のまま（第10段で揃える）。

### 日本語で申し込んだ予約の通知・予約ページと、日本語にしきれない画面（#59）

申込み時の表示言語（`booking_guests.guest_language`、`/ja` の checkout は `JA`）は予約に固定され、予約者へのメールと予約ページの言語をそれで決める。後から表示言語を変えても過去の予約の言語は変わらない。

- **日本語で出るメール**（`guest_language = JA`）：予約の確定、予約ページへのリンク（「Find your booking」）、取消・返金完了・取消依頼へのお断りのお知らせ、前日の集合案内、レビュー依頼、ホスト・事務局からのメッセージ、質問への返事、承認制の予約のメール（`templates-ja.ts`、言葉は `booking-words-ja.ts`）。英語のゲストのメールは変わらない。体験の名前は、現在の公開版の日本語原稿の商品名があればそれを、無ければ公開上の商品名を使う。ホスト・事務局のメッセージと質問への返事の本文は、ホストが書いた日本語（無ければ英語）を書いたまま使い、枠の文言だけが日本語（`ClaimedHostMessage.japanese`）。リンクは `/bookings/open?lang=ja#g=<grant>`（grant は fragment のみ。`lang=ja` は、リンクが使えなかったときの案内を日本語にするため）。
- **日本語で出る画面**：予約ページ `/bookings/{id}`（内容・集合案内・ホストとのメッセージ・取消と返金の状態・この端末のログアウト）は、予約の `guest_language` が `JA` なら日本語で出る（URL は同じ。経路の言語切替は無く、データで決まる）。予約の照会 `/bookings` と再アクセス `/bookings/open`、セッションの無い `/bookings/{id}` は、予約がまだ分からないので `?lang=ja` で日本語になる（日本語のメールのリンクが付ける）。予約ページのメッセージは、日本語の予約ではホストの日本語を読む（`GuestBookingMessages.readConversation` が `body_ja` を優先。英語の予約は従来どおり英語のみ）。
- **日本語にしきれない画面**（日本語の案内：確認メールへの返信＝NIHO事務局が日本語で対応）：

| 画面・メール | 現状 |
| --- | --- |
| 集合案内の本文（住所・入り方・持ち物・雨天時） | ホストが書いた言語のまま（枠だけ日本語）。翻訳しない |
| 質問への返事ページ `/questions/reply`（NIHO のカタログの「Ask the host」から来た質問用） | 英語のみ。日本語のメールがその旨と事務局の連絡先を書く |
| レビューの投稿 `/reviews/write` | 英語のみ（`?lang=ja` で日本語）。日本語のレビュー依頼メールがその旨と事務局の連絡先を書く |
| プライバシー | 英語は `/privacy`、日本語は `/ja/privacy`（#892。組。[privacy-notice.md](privacy-notice.md)） |
| ページのタイトル（ブラウザーのタブ）・エラーの既定の文（予約ページの metadata） | 予約ページのタブ名は英語のまま |
| 体験のページの「ホストに質問する」（NIHO のカタログの体験） | 英語のみ。このサイトで売る商品の体験ページには無い |

### 決済の取りやめ

Stripe の戻り先 `/experiences/{slug}/book?checkout=cancelled`（#884）で、予約入力は「お支払いは発生していません。席は ○:○○ まで確保しています」と「支払いに戻る」「別の日時にする」を出す。この値は何も運ばず、ログ・計測にはページの表示としてしか出ない（予約入力は `checkout` を読んだら、アドレスから外す）。#884 より前に作った Session の戻り先（詳細ページの `?checkout=cancelled`）は、Session の期限まで従来どおり「Payment was not completed」と、請求されていないこと・選び直せることを短く伝える（NIHO の商品は今までの「Checkout cancelled」のまま）。

予約入力の再開（#884、`src/lib/experience/booking-draft.ts`）：送信の直前に、リクエスト本文（key を除く）・入力した内容・選んだ日時・言語を、**同じタブの sessionStorage** に `niho:booking-draft:v1:{slug}` で残す（Stripe の URL・カード情報は残さない。URL・ログ・計測には出さない）。Stripe の URL が返ったら `stage: "pay"` にし、**席を取った答えの時刻（`heldAt`）**を残す。**席の確保として旅行者に言うのは、その答えから 30 分**（送った時刻からではない: 断られた送信は何も取っていない。サーバーの確保は 35 分、Stripe の Session は 30〜34 分なので、言った時刻までは確保されている）。このサイトの完了ページが返ったとき（無料・承認制）は消す。`/booking/return` を開いたら、このタブの記録を全部消す。記録は、**送った時刻と答えの時刻の遅いほうから 35 分**を過ぎたものを読むときに消し、画面を開いたままでも同じ時刻にページが消す（共有端末に前の人の氏名・メール・回答を残さない）。
- **埋め込みの枠は保存しない**（枠の保存域は、Stripe の取りやめで戻る最上位のページとは別。docs/embed.md）。**別の言語のページは、その記録で再開しない**（記録は言語を持ち、元の言語のページで読む。ほかの言語のページには触れない）
- **「お支払いは発生していません」と言い切るのは**：途中で止まった手続き（`pending`: 決済のページを受け取っていないので払えない）、サーバーが「まだ払われていない」と答えたとき、Stripe の取りやめから戻った直後（`?checkout=cancelled`、席の時刻の前）だけ。それ以外（再読み込み・別のタブで払ったかもしれない）は「前の手続きが途中です。続きを確かめてください」とし、**確かめる**（同じ内容・同じ `clientRequestKey` で送り直す。開いている Session は `201` で Stripe の URL を返す＝まだ払われていない、払われた予約はこのサイトの完了ページを返す＝完了ページへ、席が終わっていれば `UNAVAILABLE`。ただし仮押さえの期限の直後で webhook がまだ届いていないときや、払ったあとにホストが取り消したときも返るので、再開での `UNAVAILABLE` は「お支払いは発生していません」とは言わず、「お支払いが済んでいる場合は、確認メールをお送りします」と言う）まで「支払いに戻る」「別の日時にする」を出さない。Stripe の取りやめから戻った直後は、この確かめを自動で1回行う
- 「支払いに戻る」は、確かめで返った Stripe の URL へ行く（`pending` は残したリクエスト本文を**同じ key のまま**送り直す。同じ予約・同じ Session が返り、席も決済の画面も増えない）。内容を変えて送るときだけ新しい key（同じ key に別の内容は `REQUEST_MISMATCH`＝記録と key を消し、入力は残して新しい手続きにする）。`UNAVAILABLE`（仮押さえの期限切れ・Stripe の残り時間不足でも返る）は、同じ key で何度押しても同じなので、入力は残したまま key を作り直し、日にちを読み直す。通信の失敗・決済につながらない失敗（`pending`）も、入力と key を残すので、再読み込みしても二重に仮押さえを作らない
- 「別の日時にする」は記録を消し、入力を残したまま日にちを選び直す（前の席は期限まで残る。2 件までの上限に当たると `HOLD_LIMIT`＝いつ空くかを言う）。詳細から新しい日時で来たときは、新しい選択を先に出し、前の手続きは「前の手続きに戻る」のボタンにする

予約入力の画面（#884 の2本目、基準モック `idea/mock/guest-airy-v1/` の 2〜6）：「日時と人数」（選んだあとは行にして「変更」）→「あなたのこと」（お名前・メール・電話・質問・メモ）→「知っておいてください」→ 料金（PC は右に固定）。
- **知っておいてください**（`src/lib/experience/booking-conditions.ts`）：返金の期限を**選んだ回の日時で**（開始から取消の窓を引いた日本時間。過ぎていれば「この日時は、予約後の取消で返金されません」）、続けて参加できない条件（`notSuitableFor`）は**いくつあっても全部**、参加前の注意（`knowBeforeYouGo`）ははじめの3つを、ホストが書いた文のまま畳まずに出し、残りは**同じ画面で開く**（別のページへ送らない）。条件の内容は変えない。**同意は、条件 → 販売者 → 同意の順に、左の欄の最後へ続けて置く**（同意の文は今のまま。右の固定欄は、まとめ・合計・主ボタンだけ。主ボタンを押したとき同意が無ければ、同意の欄へ移って、下に理由を出す。スマホは、合計を条件の前に見せ、条件のすぐ下に同意と主ボタン）。埋め込みの2段目にも、同意の直前に同じ欄を出す
- **料金の内訳**（`booking-price.ts`）：大人×人数・子ども×人数・最低料金との差額の行を足すと、サーバーと同じ合計（`expectedSiteBookingTotalYen`）になる。0 円は「無料 / Free」
- **メール**：「確認のメールをお送りします。つづりを確かめてください。」と、よくある打ち間違い（gmial.com など、`booking-email.ts`）の提案（直すのは本人）。提案は、よく使われるドメインの名前の1字違い（隣の入れ替わりを含む）で、ドメインの終わりが同じときだけ。短いドメイン（au.com・me.com・msn.com・aol.com）への提案と、終わり（TLD）だけの違い（live.fr・outlook.de・gmail.con）は出さない（1字違いの別の実在のドメイン（qq.com・hp.com・nec.com）に提案すると、予約のメールが他人に届くため）。送信の直前に「確認メールの送り先：…」
- **当日用の電話**（任意）：国番号つき（`+81 90 …`）。24字まで・数字 7〜15 桁（サーバーと同じ）。入れたときだけ `guestPhone` を送る。**「その回のホスト」だけが見る**（決定 C。欄の文も「この回のホストにだけ見えます」。Admin の申込の一覧には出さない: `ManagedBookingApprovalRequest` から外した）。ホスト側の表示は別 Issue（それが入るまで、ホストの画面にはまだ出ない）
- **日時の書き方**（`booking-time.ts`）：日本時間で、日本語は「12月5日(土) 18:00–20:00」、英語は「Sat 5 Dec, 6–8 PM Japan time」。席を確保している時刻も日本時間（「20:40（日本時間）」）
- **一覧から詳細へ**：`?date=&guests=&offer=` を詳細の「日にちと人数」が読み、その日・人数で開く。日を変えても入る限り人数を保つ（`booking-party.ts`）。選んだ日が埋まっていれば「選んだ日時は埋まりました」
- 個人情報の用途の文は `/privacy` と同じ範囲（お名前・回答・メモはホストに伝わり、メールアドレスは伝わらない）。日本語の同意欄のプライバシーのリンクは `privacyPath(locale)`（`lib/privacy-link.ts`）で、日本語は `/ja/privacy`（#892）

### 参加の条件（#110）

条件の本文はまだ NIHO の契約（v1.4）と mock にしかなく、http mode の画面は条件を出さない（`journey.ts`）。`conditions_version` のある商品をここで売ると、申込が `conditionsConsent` の欠けで断られるので、公開中の商品の参加条件は旅行者向けDTOで表示し、同意値をCheckoutで照合する。

## NIHO の手数料

- 提供者ごとの設定 `provider_sale_settings`（`0025`）：`support_enabled` と `platform_fee_basis_points`（OFF は 1000、ON は 1500。DB の CHECK で組み合わせを固定）。**行が無い提供者の商品は売らない**。OFF・10% に補完しない（[admin-support.md](admin-support.md) の支援条件）。
- 予約の `pricing_snapshot.platformFee` に `{ supportEnabled, basisPoints, amount }` を固定する。`amount` は合計 × 率 ÷ 10000 の**円未満切り捨て**（api-contract.md §9.2・§9.3 に率はあるが丸めの定めが無いため、率を超えて取らない側にした）。Stripe は手数料が 1 円以上かつ請求額未満であることを求めるので、そうならない商品は売らない（¥50 の最低額と同じ扱い。今の率と最低額では起きない）。
- 設定を変えると、その後の予約から新しい率になる。受けた予約とその再送は受けたときの率のまま。
- 書き込みはサーバー運用境界に限定する。販売者はNIHOの手数料率を決めない。予約ごとに適用率をsnapshotする。

## 「この商品はここで売る」

旅行者が購入できるのは、現在有効なExperience公開版だけ。公開版が無い基底商品、本人停止中、運営停止中、Connect readinessが古い商品は売らない。同じslugの有効な公開版が複数あればCheckoutを拒否する。旧NIHO体験商品からのfallbackや販売切替は行わない。

## OWNERによる商品作成と販売

OWNERがExperience上で商品を作成し、本文・写真・開催枠・料金・取消条件を保存して公開する。必要条件を満たした公開版だけがカタログ・詳細・availability・Checkoutに反映される。公開中の通常保存では有効な公開版を保ち、未完成の編集は下書きに留める。本人はいつでも販売を停止・再開できる。

商品ID、販売者、Connect口座、公開状態、予約snapshotはブラウザーから指定させず、現在の認証済みOWNERと同じ販売者のNIHO Connect契約からサーバーが確定する。契約が利用できない場合は書込・販売をfail closedにする。

旧NIHO体験商品・予約を利用する人はいないというオーナー決定により、商品移行、旧holdの移行、二重販売切替、旧Checkout fallbackは行わない。通常の開催枠在庫と、Airbnb等から届く外部予約在庫は従来どおり同じExperience在庫判定に含める。

販売者と受取先は同一。コミュニティディナーはPanasonicが販売者・受取先であり、「NIHOkamakura」はStripe Connect口座の表示名として扱う。最少課金人数と最少催行人数は商品ごとに設定できる。貸切条件は扱わない。取消条件などの未決値は推測して補わない。

公開操作、DTO、version/CAS、エラーコードの契約は[experience-publication-api.md](experience-publication-api.md)、本人・Experience権限・Connect参照の正本は[NIHO Host v1 consumer contract](host-niho-v1-consumer.md)。consumer codeはv1に固定済みだが、NIHO APIはまだ`not-deployed`でExperienceのpublication flagも既定OFF。配備・環境設定・staging受入が揃うまでHTTP境界は閉じる。

## 旅行者向けのプライバシー（第6段の続き）

オーナー決定（2026-10-31）：ここで受けた予約と質問の旅行者向けに、短いプライバシーのページと、翻訳についての一文を足す。

- **ページ**：`/privacy`（英語）と `/ja/privacy`（日本語）は組で、どちらも index する（sitemap は `INDEXED_ENGLISH_STATIC_PATHS` と `SITE_OWNED_PAIRS`、hreflang は組、#892）。同じ部品 `apps/web/src/components/PrivacyNotice.tsx` が日英を書く（節と順番は同じ、文は各言語の読者向け、#658）。設定の読み取りは `lib/privacy-notice-settings.ts`、各節は `components/privacy/`。ホスト・書き手の節と、レビュー・アカウント・人へのメッセージ・問い合わせの節は、それぞれの設定が ON のときだけ出る。事実と根拠は [privacy-notice.md](privacy-notice.md)。見出し（英語）は「What we keep」「Why we use it」「Who sees or handles it」「How long we keep it」「Cookies」「Questions or requests」など。コードが実際にすることだけを書く：保存するもの（名前・アドレス・任意の電話・備考・回答・予約の日付と人数と金額・メッセージ・リンクのキャンペーンタグ）、使う目的、見る人（ホスト〔アドレスは見ない。電話は日付の画面だけ〕、Stripe〔カード情報は見ない〕、メールの事業者、Anthropic〔翻訳と英語の下書き。本文だけで名前・アドレス・予約情報は送らない〕、NIHO サポート）、保存期間（上の「予約者へのメール」の保存期間と同じ）、予約ページの cookie 1 つ（`HttpOnly`、体験の 30 日後まで）、問い合わせ先（確認メールへの返信と `/help`）。
- **NIHO のプライバシーポリシーへのリンク**：`EXPERIENCE_PRIVACY_POLICY_URL`（任意。https のみ・認証情報なし、それ以外は起動失敗）。未設定ならリンクを出さない。値は [experience-runtime.md](experience-runtime.md) の設定の表。
- **フッター**：公開サイトのフッターに「Privacy」（日本語のページは「プライバシー」で `/ja/privacy` へ）。フッターの枠はコードが持つので、追加の `footerLinks`（`lib/privacy-link.ts`）で足す。予約入力の規約リンクは NIHO の詳細の `legalDocuments`（データ）から出るもので、コードのリンクではないため、ここには足していない（規約の移行〔#89〕で扱う）。
- **翻訳の一文**：「Your message is translated into Japanese for the host with an AI service. Privacy」（Privacy は `/privacy` を新しいタブで開く。書きかけの文や、メモリにだけある返信 token を失わないため）。予約前の質問の「Ask the host」（`AskHost`）、返信ページ（`GuestReply`）、予約ページのメッセージ欄（`BookingMessages`）の送信欄の下に、訳が実際に動くときだけ出す。サーバーが `translationNoticeShown(config)`（`EXPERIENCE_TRANSLATION_ENABLED` と `EXPERIENCE_GUEST_MAIL_ENABLED` がともに有効。訳はメール job の段なので両方が要る。mock は常に off）で決め、真偽値だけを props で渡す。ブラウザは設定を読まない。
- **文言の確認**：オーナーが確認した（2026-10-31、#337）。文言を変えるときは、もう一度オーナーの確認を得る。配備時に `EXPERIENCE_PRIVACY_POLICY_URL` を設定する。
- **OTA で予約した旅行者（#194、オーナー決定 2026-11-01）**：見出し「If you booked through a partner site」の段落を足した。予約サイト（Airbnb・GetYourGuide・Viator・じゃらん〔Jalan〕など）から名前・人数・メール・電話・言語・メモを受け取り、体験の運営と連絡に使い、体験の 1 年後まで持つこと。flag と関係なく常に出す。この段落はオーナーの文言確認を待たずに公開してよい（同じ決定）。

## データの置き場所

- 予約者の名前・メールアドレス・電話番号・備考・回答・UTM は `booking_guests` だけに置く。`bookings`、outbox、カレンダーのイベント、Stripe の metadata（`booking_id` と出所だけ）、エラーの文、ログには出さない。経路のログは失敗の段階とエラーの class 名だけ（Stripe や DB の文は送った値を繰り返すことがあるため出さない）。
- メールアドレスは Stripe Checkout の入力欄の初期値として Stripe へ渡る（Stripe 側にも残る）。消去済みの予約では渡さない。
- 予約者の情報は体験の終了（取り消した予約は取消）から 1 年後に `eraseGuestData` で消す。メール job が毎回呼ぶ（下の「予約者へのメール」）。支払いの確認中の予約は残す。
- 予約ページ（第6段）の grant とセッションは SHA-256 だけを置き、生の値はメールのリンクの fragment と予約者の HttpOnly cookie にしか無い。予約者の情報の消去と同じ予約の行（`booking_guests`）に紐づき、使えなくなったものはメール job が消す。
- 予約ごとのメッセージ（6b）は `guest_question_threads`・`guest_question_messages` に置き、予約者の名前とアドレスは写さずに `booking_guests` から読む。予約者の情報の消去で一緒に消える。
- IP アドレスは保存しない。
- OTA で受けた予約の予約者（#194、オーナー決定 2026-11-01）は、このサイトの予約者とは別の表 `external_reservation_guests` に置く（[外部予約台帳](ota-external-reservations.md)の「予約者の情報（#194）」）。OTA の reader が読めた名前・人数の内訳・連絡先・言語・予約番号・メモだけで、金額は置かない。台帳・revision・ログ・エラーの文には出さず、push には名前だけを送るまでの間だけ載せる。体験の終了（取消は取消を読んだ時）から 1 年後に、同じメール job の段（`otaGuestErasure`）が消す。

## flag と設定

| 設定 | 内容 |
| --- | --- |
| `EXPERIENCE_GUEST_BOOKING_ENABLED` | `true` のとき http mode で 2 本の経路が開き、OWNER の予約の画面にここで受けた予約が出る。`EXPERIENCE_GUEST_MAIL_ENABLED` も `true` なら予約者の予約ページ（第6段）も開く。既定 `false`（404）。mock mode では効かない。`HOST_CONSOLE_ENABLED=true` が要る（ホストが見られない販売をしない） |
| `EXPERIENCE_HOST_ATTENDANCE_ENABLED` | `true` で予約の flag も `true` のとき、OWNER の「この回」で出欠を記録し、定員を出す（#107、`0033`）。既定 `false` |
| `EXPERIENCE_GUEST_BOOKING_CHANGE_ENABLED` | `true` で予約ページの 2 つの flag も `true` のとき、予約ページの「Change date」と 2 本の経路が開く（#720、`0094`、上の「予約の日時変更（#720）」）。既定 `false`（404）。mock mode では効かない |
| `EXPERIENCE_BOOKING_CONSENT_VERSION` | 旅行者が同意する規約の版（1〜100 字、空白なし） |
| `EXPERIENCE_DATABASE_URL` | experience DB |
| `EXPERIENCE_STRIPE_PLATFORM_SECRET_KEY` / `EXPERIENCE_STRIPE_WEBHOOK_SECRET` | 体験用に絞った Stripe の秘密鍵と、体験の Connect webhook の署名鍵（Secret Manager） |
| `SITE_URL` | Stripe の戻り先の origin。https（開発の loopback だけ http） |
| `EXPERIENCE_GUEST_MAIL_ENABLED` ほか | 予約者へのメールと消去の job。下の「予約者へのメール」。予約の flag とは独立（flag を off にしたあとに確定した支払いにも確認メールを送るため） |

flag が `true` でこれらが欠けていると、サーバーは起動しない（設定の欠けた販売をしない）。先に `0023`・`0025`・`0026`・`0029`・`0030`・`0031`・`0032` を適用する。webhook（支払いの確定、仮押さえの解放と返金）は flag によらず、experience DB と Stripe の 2 つの秘密だけで動く（flag を off にしたあとに終わる Session や返金も処理するため）。runtime role には `provider_sale_settings` の SELECT が要り、INSERT・UPDATE は移行処理・Admin の ID だけに与える。

## 後の段で足すもの

- 第5段の残り：予約前の質問・予約者からの連絡の、提供者へのメール（予約の確定と取消は #194 で足した。上の「ホストへのメール」）。
- 第6段の残り：サポートが予約のリンクを止める操作（`revokeBookingAccess`）の画面。予約のメッセージの件数をホームの「次にすること」に出すこと。
- 第7段の残り：異議申し立て。
- 予約の日時変更の今後（[#720](https://github.com/niho-life/niho-experience/issues/720)）：ホストへの変更メール、共有在庫の占有を持つ商品の変更（allocation の revision 化）、OTA予約の変更。
- 旅行者アカウントとの結び付け（オーナー決定 2026-11-28、[traveler-accounts.md](traveler-accounts.md) の「予約との結び付けとプロフィール」）：ログイン中の予約と、メールの確認リンクで確かめた過去の予約を、アカウントの一覧にまとめる。予約・連絡・取消・変更はログイン不要のまま。
- 予約者の保存期間を体験の終了から 2 年にする（オーナー決定 2026-11-28。**まだ 1 年のまま**）。変える場所は、`/privacy` の「How long we keep it」と規約を先に直したうえで、メール job の `retentionDays`（予約者だけ 730 日。OTA の予約者と予約前の質問は 365 日のまま）、この文書と [ota-external-reservations.md](ota-external-reservations.md) の「1 年」の記述。
- OWNER本人の商品作成・公開APIとHost UIの接続、NIHO本人/Connect契約の受入。
- 第10段：日本語の予約入力。

### 予約プレビューの正本

通常のmockログインも `?mock=site-bookings` も、同じ提供者単位のExperience予約fixtureを使う。ホーム・予約一覧・開催回・メッセージ・予約通訳のdeep linkは同じpublic booking IDを指す。予約・返金・出欠は読み取り専用、メッセージのプレビュー返信は画面内だけで保持し、実メールや決済へ送らない。旧NIHO予約の承認・取消を模した画面テストはこの経路の受入に使わない。

## 予約を受けられる版（#705）

予約の条件・checkout・販売可能 slug は、公開ページの版（`current_publication_id`）ではなく、予約が開いている間だけ入る販売版（`booking_publication_id`）と `status='PUBLISHED'` を読む。ページだけを公開した体験（販売者なし）は、条件が `null`、販売可能 slug に入らず、checkout は `StoreNotFoundError` で断る。HTTP の `bookingRouteAllowedForSlug` はその前の二つ目の鍵。詳しくは [host-publication.md](host-publication.md)。
