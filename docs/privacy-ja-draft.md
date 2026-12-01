# プライバシー（日本語版）の文面案と、ホストの登録情報の節の案

**状態：draft。未公開・未適用。公開ページ（`/privacy`・`/ja/privacy`）は変えていない。** オーナーの文面確認のあとに、`/ja/privacy` と同意欄のリンクを別 PR で作る（Issue #892、Epic #883、決定 E）。

- 根拠は `origin/main`（9ea01bdf、2026-12-01）のコードと docs。事実の表（根拠のファイル名つき）は Issue #892 のコメントにある。この文書は、その表から書いた**文面案**。
- 「**〔要確認〕**」は、コードや docs で事実を確かめられないもの、または法的な判断が要るもの。埋めずに残してある。オーナーの確認のあとに決める。
- 文面は、今の英語版（`PrivacyNotice.tsx`）の構成に合わせた。日本語と英語は同じ順・同じ節にして、それぞれの読者に向けて書く（#658）。
- 今の英語版が実際と違う、または足りない点は、末尾の「今の英語版を直す点」にまとめた（直すのは、確認のあとの別 PR）。

---

## 1. 旅行者向け：日本語の原稿案

> ### プライバシー
> **あなたの情報の取り扱いについて**
>
> このページは、このサイトでの予約、ホストへの質問、問い合わせ、パートナーサイト経由の予約での、情報の取り扱いについて書いています。
>
> #### 集めるもの
> **予約するとき**：お名前、メールアドレス、ホストへのメモ、申込時の質問への答え、予約の内容（日にち・人数・金額）、表示していた言語、同意した規約の版、ホストとのメッセージ。リンクに広告などの目印（utm_source・utm_medium・utm_campaign・utm_content）が付いていたときは、それも保存します（ブラウザーの「トラッキングしない」設定がオンのときは、保存しません）。ホストのサイトに置かれた予約フォームから予約したときは、そのサイトのアドレス（見ていたページのアドレスではありません）を保存します。〔要確認：電話番号。今の予約フォームには電話番号の欄が無い（`BookingForm.tsx:73`、`journey.ts:19`）。英語版の「電話番号」の記載を、削るか、欄を足すまで残すか〕
>
> **ホストに質問するとき**：お名前、メールアドレス、質問の種類（子ども・食事・行き方・言葉・そのほか）、メッセージ。〔要確認：日本語サイトの「人へのメッセージ」（`EXPERIENCE_PERSON_MESSAGES_ENABLED`）が本番で有効になるなら、同じ節に入れる〕
>
> **問い合わせるとき**（学校・企業・団体の訪問、グループ、体験の掲載の相談）：お名前、メールアドレス、メッセージ、任意の入力（団体名、目的、人数、日程、会場、予算、支払い方法など）、問い合わせの入り口（体験やホストの名前を含む）。リンクに広告などの目印が付いていたときは、それも保存します。
>
> **パートナーサイトから予約したとき**：パートナーサイトから、お名前、人数、メールアドレス、電話番号、言語、メモ、予約番号を受け取ります。体験の運営と連絡のために使い、体験の1年後まで保存します。〔要確認：サイト名。今の英語版は「Airbnb、GetYourGuide、Viator、Jalan など」と書くが、コードで読み取れるのは GetYourGuide だけ（`reservation-reader-registry.mjs`）。「一部のパートナーサイト」とするか〕
>
> #### 使い道
> 予約を進めるため、予約のメールを送るため、ホストが当日の準備をして返事をするため。
>
> #### だれが見る・扱うか
> - **ホスト**：お名前、人数、言語、メモ、答え、メッセージを見ます。メールアドレスは見ません。電話番号を入力したときは、その日のホストの画面にだけ出ます。パートナーサイトから入った予約では、ホストのオーナーと、担当のスタッフが、メールアドレスと電話番号とメモも見ます。〔要確認：NIHO サポートの予約でホストが受け取る「緊急時の連絡先」（`experience-sales-terms.md:69`）。コードでは、お名前・電話番号（入力したとき）・メモ・答えが渡る〕
> - **Stripe**：お支払いを受け付けます。カード番号は Stripe のページで入力するため、こちらには届きません。Stripe に、メールアドレス、体験名、金額、予約の番号を渡します（お名前は渡しません）。お支払いは、ホストの Stripe アカウント（NIHO サポートの予約では NIHO のアカウント）で受け付けます。
> - **メールの送信**：予約のメールなどを、Google Workspace のメールで送ります。メールの種類は、予約ページのリンク、返信の知らせ、取消・返金の知らせ、前日の集合場所の案内、レビューのお願い、問い合わせの受付です。〔要確認：事業者名を書くか、「メールの送信事業者」とするか（SMTP の相手は共有の秘密情報にあり、コードに無い）〕
> - **Anthropic（Claude の提供元）**：翻訳を使うとき、あなたのメッセージの文章を、ホストのために日本語へ翻訳する目的で受け取ります。英語で書かれたメッセージだけが対象です。お名前、メールアドレス、予約の内容は送りません。ホストが頼んだときは、レビューの文章も翻訳のために送ります。メッセージに書いた内容は、そのまま送られます。
> - **NIHO の事務局**：助けが必要なときや、お支払い・返金・取消の確認が要るときに、予約を開きます。
> - **地図（Mapbox）**：地図を表示するとき、あなたのブラウザーが Mapbox に直接つながり、地図の画像の要求と、IP アドレス、見ているサイトの名前が渡ります。〔要確認：本番の地図の有無（`deploy-production.yml` は本番のビルドに Mapbox のトークンを要求する）。Mapbox の計測の設定〕
> - **YouTube**：動画を再生するボタンを押したときだけ、YouTube（プライバシー強化モード）に要求が届きます。
>
> #### 外国への提供〔要確認：法的な判断〕
> Stripe、Anthropic、Google、Mapbox などの外国の事業者に、上の情報を渡します。個人情報保護法の「外国にある第三者への提供」（28条）に当たるかどうか、書く内容（国名・その国の制度・事業者の措置）は、確認のうえで決める。サーバーの所在地（本番のデータベースの地域）も、リポジトリでは確かめられない（`asia-northeast1` は staging の記載だけ）。
>
> #### 保存する期間
> - 予約の情報（お名前、メールアドレス、電話番号、メモ、答え、広告などの目印、取消の理由）と、ホストとのメッセージは、体験の1年後に消します。取消した予約は、取消の1年後に消します。消したあとも、予約の日にち・人数・金額は、お名前などを付けずに残します。
> - 支払いの確認、返金、取消の相談が続いているときは、終わるまで残します。
> - 予約前の質問は、最後のメッセージの1年後に消します。
> - 問い合わせは、対応が終わった（「完了」にした）1年後に消します。〔要確認：自動の削除は無く、事務局が月に1回、確かめて手で消す（`group-inquiry.md`）。「完了」にならないものは消えない。この運用を書いてよいか〕
> - パートナーサイトから受け取った情報は、体験の1年後（取消した予約は、取消の1年後）に消します。
> - 〔要確認：予約の保存期間は、オーナー決定（2026-11-28）で「体験の終了から2年」に変わる予定だが、コードは1年のまま（`drain.ts:62`、`guest-booking.md:398`）。公開する文は、コードを変えるのと同じ日に合わせる〕
>
> #### クッキー
> 予約ページは、予約ごとに1つ、必須のクッキーを使います。メールのリンクを開いたあとに付き、その予約だけを開いたままにします。ページのスクリプトからは読めません（HttpOnly）。最長で体験の30日後まで、ログアウトしたときや、30日開かないときは、その前に切れます。
>
> 〔要確認：アクセス計測。日本語のページ（`/ja/…`）には Google アナリティクスも Umami も読み込まれない（`(ja)/ja/layout.tsx`）。英語のページの Google アナリティクスの節（60日のクッキー、180日の選択の保存、2か月の保存、Google Signals とユーザー ID はオフ）は英語版にあり、日本語の読者にも同じ設定が及ぶ。日本語版に同じ節を置くか、「日本語のページでは使いません」と書くか〕
>
> #### 質問・請求の窓口
> 情報についての質問、訂正・削除・開示のお願いは、予約のメールに返信するか、予約のヘルプからご連絡ください。〔要確認：事業者名・住所・代表者（または責任者）、個人情報の窓口、開示等の請求の手続き。コードにも docs にも無い。今の `/help` は FAQ のページで、窓口ではない〕

---

## 2. 英語版に足す「ホストの登録情報」の節の案（日本語版にも同じ節を置く）

今の `/privacy` は旅行者向けで、ホストの登録情報の記載が無い。ホストの登録画面とホスト規約は、この `/privacy` への同意を求めている（`HostSelfRegistrationForm.tsx:167`、`host-terms.ts` の privacy の節）。次の節を足す案。

### 日本語

> #### ホストとして登録した方の情報
>
> **集めるもの**
> - 登録のとき：ホストの種別（個人／団体・お店）、掲載名（日本語・英語）、連絡用のメールアドレス、同意した規約の版と日時。
> - NIHO アカウントでのログイン：NIHO アカウントの識別番号と、ログインした日時。登録のときだけ、NIHO アカウントの名前とメールアドレス（と写真）を受け取り、掲載名と連絡用メールアドレスの初めの値に使います（保存するのは、あなたが確定した値です）。
> - 公開する情報：ホストの紹介文、写真、メンバーのプロフィール（名前・肩書き・紹介・写真）。
> - 特定商取引法に基づく表記（独立販売を選んだ場合）：販売者の名前、運営責任者、所在地、電話番号、メールアドレス。
> - 受取口座：口座の登録（本人確認と銀行口座の入力）は Stripe の画面で行い、こちらには口座番号を保存しません。保存するのは、Stripe のアカウントの番号、状態、同意した日時です。
> - 通知：通知のメールアドレス、通知の設定、プッシュ通知を受ける端末の情報（配信先の URL と鍵、端末の種類）。
> - メンバー：招待したメールアドレス（受け取られる、取り消す、または期限が来ると消します）。
> - Google カレンダーをつなぐとき：Google の許可（更新用のトークンは暗号化して保存）と、選んだカレンダーの空き時間。カレンダーに書くのは、体験名・時刻・人数で、お客様の名前や連絡先は書きません。
>
> **だれが見るか**
> - 公開されるもの：掲載名、ホストの紹介文、写真、メンバーのプロフィール、特定商取引法に基づく表記（所在地・電話番号・メールアドレスは、体験のページの「特定商取引法に基づく表記」にそのまま載ります）。
> - NIHO の事務局は、ホストの一覧、登録の内容、連絡用のメールアドレスを見ます。
> - ホストのメンバーは、役割に応じて、ホストの画面を見ます。
>
> **渡す先**
> - **NIHO（NIHO アカウント）**：ログインの確認と、アカウントの状態の確認のために、NIHO アカウントの識別番号をやり取りします。
> - **Stripe**：受取口座の登録と、お支払い・報酬の支払いのため。
> - **Google**：カレンダーをつなぐとき（Google カレンダー）、写真などの保存・配信（Google Cloud）。
> - **Anthropic**：ホストの紹介文やメンバーのプロフィールの日本語を、英語の案にするとき、その文章を渡します。保存するかどうかは、あなたが確かめて決めます。
> - **メールの送信**：連絡用メールアドレスの確認、予約・質問の知らせ、招待のメールを送るため。
> - **ブラウザーのプッシュ通知の配信事業者**（FCM・Mozilla・Apple・Windows）：プッシュ通知を受けるとき。
>
> **保存する期間**〔要確認〕
> 登録の情報（NIHO アカウントとの結び付け、掲載名、連絡用メールアドレス、同意の記録）、販売者表示、受取口座の同意、ホストとメンバーのプロフィールには、消す期間のきまりも、退会や削除の手続きも、今のコードと docs には見つからない。公開した紹介文と写真は、ホストが自分で消せる（写真は、外すと保存先からも消える）。次のものは決まっている：ログインの記録は、使わなければ14日、最長30日で切れる。メールアドレスの確認の依頼は、使ったあと24時間で消える。メンバーの招待のメールアドレスは、受け取り・取消・期限のあとに消える。プッシュ通知の宛先は、ログアウトや無効になったときに消える。
>
> **お問い合わせ**
> 登録した情報についての質問、訂正・削除のお願いは、〔要確認：窓口〕へ。

### English（同じ内容。翻訳案）

> #### If you registered as a host
> **What we keep.** When you register: your type (individual or business), your listing name (Japanese and English), your contact email address, and the version and time of the terms you agreed to. When you sign in with a NIHO account: its identifier and the sign-in time; at registration only, we also receive its name, email address and photo to pre-fill your listing name and contact address (we keep the values you confirm). What you choose to publish: your host introduction, photo and member profiles. Seller information under the Specified Commercial Transactions Act, if you sell independently: seller name, person in charge, address, phone number and email address. Payout account: you enter your identity and bank details on Stripe's page, so we never keep a bank account number; we keep the Stripe account ID, its status and the time you agreed. Notifications: your notification email address, your settings and, for push, the device's delivery address and keys and its type. Team: the email address you invited (removed once the invitation is accepted, revoked or expired). If you connect Google Calendar: the Google permission (the refresh token is stored encrypted) and the busy times of the calendars you choose; events we write contain the experience title, time and party size, never a guest's name or contact.
>
> **Who sees it.** Published: your listing name, introduction, photo, member profiles and seller information (address, phone and email appear as written on the experience's seller information page). The NIHO office sees the host list, your registration details and your contact email. Your team sees the host screens according to their role.
>
> **Who handles it.** NIHO (sign-in and account status, by identifier), Stripe (payout account, payments and payouts), Google (Calendar; Cloud storage and delivery), Anthropic (the Japanese text of your introduction or a member profile, when you ask for a draft in English), our email provider, and browser push services (FCM, Mozilla, Apple, Windows).
>
> **How long.** [To confirm] There is no deletion rule or withdrawal procedure for registration data, seller information, payout consent or profiles in the current code. Sign-in sessions end after 14 days idle (30 days at most); email-confirmation requests are deleted 24 hours after use; invitation addresses are removed once the invitation is used, revoked or expired; push destinations are removed when you sign out or they stop working.

### 記事の書き手（/write）向けの1段落の案

> 記事を書く方：NIHO アカウントの識別番号でログインします（名前・写真・メールアドレスは受け取りません）。記事の末尾に出す「著者」の名前・肩書き・紹介は、あなたが入力したものが、記事のページに公開されます。ホストが記事の書き手を招待するとき、入力されたメールアドレスは NIHO に渡され、こちらでは保存しません。公開した記事は、止めると見えなくなりますが、公開した版の記録は残ります。〔要確認：書き手の記録の保存期間と削除の手続き。コードには見つからない〕

---

## 3. 要確認（オーナーの確認が要るもの）

事実が確かめられないもの：
1. 本番のデータベースとストレージの地域。Stripe・Anthropic・Google・Mapbox・Umami の処理の所在地。
2. Anthropic の側の保存期間。GA4 の設定（2か月の保存、ユーザー ID のオフ）は、docs（`growth/analytics-decision.md`）にだけ記録され、コードでは確かめられない。
3. 本番で有効になっているもの：Umami（`UMAMI_WEBSITE_ID`）、GA4（NIHO の設定 API が測定 ID を返すか）、パートナー予約の氏名などの保存（`EXPERIENCE_OTA_GUEST_DETAILS_ENABLED`）、旅行者アカウント、人へのメッセージ、ホスト登録、チーム招待。
4. メールの送信事業者（Google Workspace と docs にあるが、SMTP の相手は秘密情報）。Workspace の送信済みメールの保存期間。
5. パートナー予約の読み取りに Claude Code（MCP 経由）が関わる点（`ota-worker/src/claude-runner.mjs`）。ゲストの情報がモデルに渡らないことを、確かめられていない。
6. 通訳の部屋（予約に結び付く部屋）で、NIHO の側が何を保存するか。

法的な判断が要るもの：
1. 事業者名・住所・代表者（責任者）・個人情報の窓口・開示等の請求の手続き。コードにも docs にも無い。
2. 外国にある第三者への提供（個人情報保護法28条）の書き方。
3. 「第三者提供」にあたるか（Stripe、ホスト、事務局、メール事業者などの整理）と、「委託」の整理。
4. 予約の保存期間（今は1年、決定は2年。同じ日に合わせる）。レビュー（公開と同時、削除の手続き無し）・出欠の記録・取消と返金の記録・販売者表示・受取口座の同意・プロフィール・NIHO アカウントとの結び付けの記録の、保存期間。
5. 問い合わせの削除（月1回の手動。「完了」にならないものは消えない）を、そのまま文に書いてよいか。
6. ホストと書き手の、退会・削除・書き出しの手続き（今は無い）。
7. 販売者表示の所在地・電話番号・メールアドレスを、特定商取引法の表記として公開することの、ホストへの説明の位置（今の画面の説明は、入力欄の横の「旅行者に公開される販売者の名前です」と、公開中の体験が無いときの注記）。
8. 旅行者の「18歳未満」「健康情報」を答えに書いた場合の扱い（申込時の質問は自由記述）。
9. 英語版と日本語版で、同意の文面とリンクの先を揃えるか（予約・質問・登録の同意欄）。

---

## 4. 今の英語版（`PrivacyNotice.tsx`）を直す点

確認のあとの別 PR で、日本語版と同時に直す案（今は変えない）。

| 今の記載 | 実際（根拠は Issue #892 のコメント） | 直し方 |
| --- | --- | --- |
| 予約：電話番号（あれば） | 今の予約フォームに欄が無い（API は受け付ける）。**#884 の2本目で、予約フォームに任意の電話が入る予定。その PR が入ってから、この行と、1.の「電話番号」の〔要確認〕を合わせる**（入るなら、英語版の記載はそのまま使える） | #884 のあとに決める |
| 広告などの目印 | 4つ（source・medium・campaign・content）。「トラッキングしない」設定のときは保存しない | 4つと、その例外を書く |
| 質問：名前・メール・メッセージ | ほかに、質問の種類と言語 | 足す |
| パートナー：Airbnb・GetYourGuide・Viator・Jalan など | 読み取りがあるのは GetYourGuide だけ。予約番号も受け取る | 「一部のパートナーサイト」にするか、実際のサイト名 |
| 問い合わせ：見ていたページ | 入り口の種類、体験・ホストの名前、広告の目印3つ（content は無し） | 書き換える。任意の入力の項目も広げる |
| 問い合わせ：完了の1年後に消す | 自動の削除は無い。月1回の手動 | 実態に合わせる〔要確認〕 |
| 問い合わせの確認メール | 事務局にも全文が届く | 足す |
| Stripe：メールを渡す | ほかに、体験名・金額・予約の番号。ホストの Stripe アカウントでの決済 | 足す |
| メール事業者 | Google Workspace。メールの種類は多い | 名前と種類〔要確認〕 |
| Anthropic：メッセージ | 英語のメッセージだけ。レビューも（ホストが頼んだとき） | 足す |
| 予約ページへの連絡先：予約メールに返信、ヘルプ | 窓口の事業者名・住所が無い。ヘルプは FAQ | 窓口を書く〔要確認〕 |
| 予約ページのクッキー | メールのリンクを開いたあとに付く | 足す |
| 「予約ページには計測を送らない」 | GA4 は許可した公開ページだけ。Umami（有効なら）は予約入力の表示と決済開始に、金額が付く | Umami を使うかを決めてから〔要確認〕 |
| （無い） | レビュー（表示名・本文・タグ・ホストへの非公開のメモ。公開と同時、削除の手続き無し） | 足す、または手続きを作る〔要確認〕 |
| （無い） | Mapbox、YouTube、Cloudflare と Google Cloud（配信・保存）、旅行者アカウント、通訳 | 足す〔要確認〕 |
| （無い） | ホストの登録情報 | 上の「2.」の節 |
