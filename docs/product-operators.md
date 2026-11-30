# 商品限定運営者

Issue #196 の商品限定運営者は、NIHO の provider member とは別の Experience 内認可である。NIHO は毎回、現在のアカウント identity と host API の接続状態を検証する。Experience はその後に `(provider, product, NIHO user)` の有効な grant を検証する。`OPERATOR` はExperience内のカレンダー用区分であり、NIHO の `HostProvider`、OWNER / EDITOR / COHOST、通常の provider-wide API を拡張しない。

## 招待

- Admin は DB にある商品と100字以内の内部用担当名を選び、7日以内の招待を作る。メール送信とNIHO user ID入力は行わない。
- token は32 byte乱数を base64url にし、作成レスポンスの URL fragment で一度だけ返す。DBには SHA-256 digest だけを保存する。同じ command の再送でtokenを再表示しない。
- `/host/invitations/<uuid>#<token>` は最初の inline script でfragmentをmemoryへ移してURLから消す。prepare POSTは権限を付けず、purpose分離した10分以内のHttpOnly cookieへ移すだけである。
- 既存ホストはNIHO identityの`hst_`に商品grantを付ける。ホストアカウントを持たない人は、NIHOで本人確認した後に招待ページへ戻り、「参加する」を押した時点で、メールなしの`hst_`・`INVITATION`のidentity結び付け・通常のホストセッション・対象商品のgrantを1 transactionで作る。ログインしただけ、招待を開いただけではExperienceアカウントを作らない。
- この`hst_`はNIHO identityとホスト画面のセッションを持つ最小のアカウントで、provider、provider membership、販売者プロフィール、規約同意、受取口座を作らない。招待が与える権限は引き続き招待された1商品のカレンダー運営と定義済みのOTA予約操作だけである。
- accept POSTだけが、freshなNIHO identityへgrantを束縛する。同じ本人の再送は同じgrantを返し、別人、期限切れ、失効、別UUID cookieを拒否する。アカウント作成・identity結び付け・セッション発行・grant付与のいずれかが失敗したら全てrollbackする。

## カレンダー境界

calendar read/write は共通の商品predicateを使う。mutationのlock順は provider inventory mutex、membershipまたはgrant row `FOR SHARE`、過去command、product/ruleである。grant revokeとinvite accept/revokeも同じprovider mutexから始めるため、revoke commit後の新規writeと過去receiptの返却を拒否する。

operator response は許可商品だけを返す。予約人数、空席数、Google busy interval、外部account/calendar IDを返さない。日時変更可否は内部の予約状態から `canReschedule` として返し、availability判定はproviderと同じinventory evaluatorをサーバー内で使う。予約、CSV、通知、売上、返金、Google管理、商品原稿は従来どおりprovider membershipを必要とする。

例外は OTA の予約（#194、オーナー決定 2026-11-01）。担当の商品の分だけ、詳細（予約者の名前・連絡先・OTA の予約番号を含む）を読め、通知を受ける。

- **読む**：`HostOtaBookings`（[外部予約台帳](ota-external-reservations.md)の「予約者の情報（#194）」）。読める商品は有効で期限内の grant からサーバーで決め、リクエストからは取らない。`calendarScope=OPERATOR` のときは local の OWNER 行があっても OWNER として扱わない。担当外の商品を指定すると拒否、詳細は「見つかりません」。外部 account ID・外部予約 ID・listing・calendar ID・金額は返さない。
- **通知**：OTA の予約の新規・取消・日時変更の push は、商品の OWNER と担当の運営者の端末だけに送る（`HostPushSubscriptions.productRecipients`）。同じ人へメールも送る（`EXPERIENCE_HOST_MAIL_ENABLED`、宛先はログインで写した NIHO の確認済みのメールか、設定 › 通知で選んだアドレス）。grant の失効・期限切れの後は送らず、宛先も消す（membership も grant も無くなった人）。運営者のメニューには、このサイトがホストへメールを送る間（`EXPERIENCE_HOST_MAIL_ENABLED`）だけ「設定」が加わり、設定 › 通知 › 宛先と「アカウント」だけを出す（提供者の設定は出さない。`calendarConsoleChoices` の `screens`）。
- このサイトで受けた予約（`booking_guests` のある予約）・NIHO の予約・売上・返金は、今までどおり OWNER だけ。
- 画面：運営者のナビに「予約」が加わり、担当の商品の OTA の予約だけを一覧・詳細・「この回」で読む（出欠は記録できる。[外部予約台帳](ota-external-reservations.md)の「ホストの画面（#194）」）。

grant失効は新しいcalendar変更を止めるだけで、providerが所有する既存枠、予約、channel jobを削除しない。external account/listingの委任解除とversion fenceは別の台帳契約として維持する。

現在のNIHO provider一覧にない運営者と、NIHOで権限を下げられた担当者には、サーバーで `calendarScope=OPERATOR` を設定する。この値はリクエストから採らず、Storeの全カレンダー認可でもprovider所属を根拠に使わない。Experience側に古いOWNER行が残っていても担当外商品へ広がらず、カレンダー以外のStore操作も拒否する。

## 配備

`0013_product_operators.sql` をAPIより先に適用する。migrationは数値prefixだけでなく完全なファイル名で識別し、名前順で適用する。既存の `0010_guide_body_media.sql` と `0010_shared_inventory.sql` は独立した2ファイルであり、両方必要になる。適用済みファイルの改名・再実行はしない。

runtimeにはinvitation/grantのSELECT・INSERT・UPDATEと、command/auditのSELECT・INSERTだけを付ける。command/auditのUPDATE・DELETEやprovider所属の権限変更は付けない。初期bootstrap scriptは0001〜0004だけを対象にするため、それを実行済みであっても新しいmigration・DML権限の受入を省略しない。HTTPの既定OFF flag、NIHO認証連携、本番切替のゲートは維持する。

NIHOの既存COHOSTが持つprovider全体の閲覧は維持する。カレンダーActorは現在のNIHO役割を `calendarRoleCeiling` に正規化し、local OWNERが古い場合でも有効なローカル役割との低い方を使う。COHOSTはVIEWERを上限とし、担当grantなしではStore内部の保存も拒否する。担当grantがあるCOHOSTは商品限定のActor・choice・ホーム遷移に揃え、カレンダーだけを見せる。
