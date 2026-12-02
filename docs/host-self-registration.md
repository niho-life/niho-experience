# 自分でホスト登録する（Epic #700、段階 2b＝#708）

NIHO アカウントを持つ人が、事務局を通さずにホストとして登録する流れの、画面と入口です。登録の store（provider・公開名・OWNER・規約の同意・連絡用アドレス）は段階 2a（#707）。用語は [用語集](glossary.md)、モックは `idea/mock/host-self-registration-v2/index.html`。

掲載名の登録後の編集、公開同意、公開中の体験ページへの反映については [ホストの掲載名](host-public-name.md) を参照。

`EXPERIENCE_HOST_SELF_REGISTRATION_ENABLED`（既定 `false`、配備変数 `HOST_SELF_REGISTRATION_ENABLED`）が `true` のときだけ動く。OFF のあいだは、`/host/start`・`/host/terms`・`/host/api/registration` は 404、`/host/auth/login?intent=register` の `intent` は無視され、ふつうのログイン、未登録の案内も今のまま。http では `HOST_CONSOLE_ENABLED`・`EXPERIENCE_HOST_ACCOUNTS_ENABLED`・`EXPERIENCE_HOST_NIHO_LOGIN_ENABLED`・`EXPERIENCE_HOST_MAIL_ENABLED`・DB（migration 0093）が必須。プレビュー（mock）は NIHO ログインだけで動き、何も保存しない。**ホームの入口（`/host`、`/ja/host`）の切り替えは段階 5（#712）。この段階では変えない。**

## 流れ

```
/host/auth/login?intent=register ──▶ NIHO（本人確認だけ）──▶ /host/auth/callback
   （ホストのセッションがあるブラウザでは、「ホストとして登録する」「登録を続ける」は `switch=1` を付け、必ず NIHO を通す。付けないと、ログインの経路が
     「すでにログイン中なら直行」でそのセッションのまま /host/start へ進み、別のアカウントのつもりのホストが、いまのセッションのアカウントのものになる。#890）
     ├ NIHO アカウントに結び付いた hst_ がある ──▶ ふつうのサインイン → /host/home（今と同じ）
     └ 無い ─┬ intent=register の人だけ ──▶ 登録 cookie を置いて /host/start（DB には何も作らない）
             └ ふつうのログイン ──▶ /host/auth/error?reason=unregistered（ADR 0004 §5。登録へは進まない。#890）

/host/auth/error?reason=unregistered（ふつうのログインで未登録）
     ├ 「別の方法でやり直す」（主。`switch=1` で NIHO のアカウント選択）
     ├ 「ホストとして登録する」（本人の選択。`intent=register` でもう一度ログイン。flag ON のとき）
     └ 「NIHOに問い合わせ」
   別の方法で入った人が、知らないうちに2つ目のホストを作らないための段階（登録するまで何も作られない）。

/host/start（サーバーで状態を決める）
     ├ 有効な登録 cookie ──▶ フォーム（NIHOが共有した表示名・連絡先メールを初期値に。掲載名は個人のときだけ）
     ├ cookie なし・ホストのセッションあり（ライター・メンバー・すでにオーナーの人も）──▶ 同じフォーム（アカウントにホストを足す。30 件まで）
     └ どちらでもない ──▶ /host/auth/login?intent=register

POST /host/api/registration ──▶ registerHostSelf（cookie）／registerHostSelfForAccount（セッション）──▶ /host/home?providerId=…
```

## ログインの印（`__Secure-niho_host_register`、#890）

`intent=register` のログインを始めたブラウザに、**中身の無い**印（値 `1`、`HttpOnly`・`Secure`・`SameSite=Lax`、`Path=/host/auth`、30 分）を置く。ログインの cookie（10 分）が切れたあとに戻ってきた人のエラー画面（`expired`）が、「登録のログインだった」と分かって「登録を続ける」を出せるようにするため（旅行者の `__Secure-niho_traveler_login` と同じ作り）。ふつうのログインを始めたとき、登録の cookie を置いたとき、サインインできたときに消す。アカウントも身元も持たない。

## 登録 cookie

| 項目 | 値 |
| --- | --- |
| 名前 | `__Secure-niho_host_registration` |
| 中身 | NIHO user ID・NIHO でログインした時刻（`authTime`）・共有された表示名（80 文字まで）・連絡先メール（254 文字まで）・期限（暗号化。`cookie-seal.ts`、用途 `host-registration`。共有が無ければ表示名・メールは入れず、トークンも入れない） |
| 期限 | 30 分 |
| 属性 | HttpOnly・Secure・SameSite=Lax・`Path=/host`（`/host/start` と `/host/api/registration` が読む。ブラウザの JavaScript には渡さない） |
| 消えるとき | 登録できたとき、すでに登録済みと分かったとき |

NIHO Loginでホスト登録へ進むときだけ `openid profile email` を要求する。NIHOの確認画面で共有内容を確認してから、`User.displayName`・`User.picture`・`User.email` を受け取る。表示名は個人のホストの掲載名の初期値、メールは連絡用メール欄の初期値になり、どちらも書き換えられる。写真は登録フォームや公開ページには使わず、ホストアカウント画面のプロフィール写真としてセッションに保持する。3つともサーバーで検証し、ログ・計測には出さない。メールは短時間の登録cookieだけに保持し、通知先として未確認なので、登録後に確認メールで確認するまでは通知先として使わない。一般のNIHOログインは `openid profile` で表示名・写真をホストアカウント画面に使い、メールは要求しない。旅行者とライターの入口は本人確認だけのまま。

## 登録 API

`POST /host/api/registration`（同一 origin のみ・JSON・4 KiB まで・`private, no-store`）

入力：`{ providerKind: "PERSON"|"BUSINESS", publicDisplayName, publicDisplayNameEn: string|null, notificationEmail, hostTermsVersion, termsAccepted: true, registrationFor }`（この 7 つだけ）。誰が登録するかは、body ではなく cookie から決める。`registrationFor` は、**画面を描いたときにサーバーが渡した「どの身元で登録するか」の印**（`registrationSubject`。登録 cookie の NIHO アカウントなら `n.`、セッションのホストアカウントなら `a.` ＋ サーバーの秘密鍵による HMAC。ID は取り出せず推測もできない）で、サーバーは、いまの身元から作った印と一致するときだけ登録する（#890）。

成功：`200 { ok: true, redirect, confirmation }`（互換入口 `/host/home?providerId=…`。公開前なので体験へ転送）。`confirmation` は `"sent"`（連絡先の確認メールを送る。初めて確認するアドレス）か `"none"`（NIHO の確認済みアドレスと同じなど、メールは要らない。#890）。cookie の登録では、既存のサインインと同じやり方でセッション cookie を置き、前のセッションを終える。

失敗：`{ error: { code, field?, limit? } }`

| code | status | 意味 |
| --- | --- | --- |
| `PUBLIC_NAME_INVALID` | 422 | 掲載名が空・100 文字超・制御文字など（`field`: `name`／`nameEn`） |
| `PUBLIC_NAME_RESERVED` | 422 | NIHO・事務局を名乗る名前 |
| `EMAIL_INVALID` | 422 | メールの形 |
| `TERMS_REQUIRED` | 422 | 規約に同意していない |
| `OWNER_LIMIT_REACHED` | 409 | 30 件まで（`limit`） |
| `ACCOUNT_SUSPENDED` | 403 | アカウントの停止 |
| `ALREADY_REGISTERED` | 409 | すでに結び付いている（cookie を消す。ふつうにログインへ） |
| `REGISTRATION_EXPIRED` | 401 | cookie が無い・期限切れ・改ざん。かつセッションも無い。**画面を開いたのは NIHO のログイン（印が `n.`）なのに、いまは登録 cookie が無いときも**（30 分を過ぎて cookie が切れ、ブラウザに残っていた別のアカウントのセッションに落ちて、黙ってそのアカウントにホストを足さない）。画面は、何も登録されていないこと・ログインし直すと入力が戻ることを言う |
| `ACCOUNT_CHANGED` | 409 | 画面を開いたときの身元と、いまの身元が違う（別のタブで別のアカウントになった、印が不正など）。何も登録しない。画面は「画面を読み込み直して、どのアカウントで登録するかを確かめてください」 |
| `RATE_LIMITED` | 429 | 確認のメールの回数（1 時間 5 通）。`retry-after` つき |
| `FORBIDDEN` | 403 | 同一 origin でない |
| `TERMS_CHANGED` | 409 | 画面を開いたあとにホスト規約が新しくなった（`hostTermsVersion` が今の版でない。#890）。画面は専用の文で、読み直して同意し直すことを言う |
| `INVALID_INPUT` | 400／409／413／415／422 | 形が違う など |
| `UNAVAILABLE` | 503 | store に届かない |

失敗しても入力は画面に残る。

## 登録画面（`/host/start`、#890）

- 見た目と順序は基準モック `idea/mock/guest-airy-v1/` の 11：白い画面に、上の帯（戻る・「ホストとして登録」）と1本の狭い列。「◯◯さんの NIHO アカウント　変える」→ 問い「どんな名前で載せますか」→「名前や種別は、あとで変えられます。」→ 種別（個人・お店・団体）→ 載せる名前 → 連絡用のメール（「確認のメールが届きます（24 時間以内に開いてください）」）→ 同意（今の文面）→ 主ボタン「登録する」（54px）→「登録するまで、何も作られません　やめる」。聞くのは3つで、**英語の掲載名は聞かない**（API には `null` を送る。空のとき英語のページには日本語の名前を出し、あとから設定で足せる）。
- どのアカウントで入っているか（NIHO アカウントの名前。無ければ「NIHO アカウント」。メールアドレスは名前の代わりにしない）を先に言う。「登録の手続きは 30 分で切れます。書いた内容は、このタブに残ります」と「NIHOに問い合わせ」もある。ホストを足すとき（セッション）は、足す先のアカウントの名前を言い、いま確認済みの通知の宛先があれば、メール欄の初期値にして「通知の宛先は、あなたのすべてのホストで共通です」と言う（同じ宛先なら確認のメールは要らない。`confirmation: "none"`）。
- 入力（種別・掲載名・連絡用メール）は、このタブの `sessionStorage` にだけ残す（キー `niho-host-registration-draft`、URL・ログ・計測・ほかのタブには出さない）。持ち主の印はサーバーが渡す登録対象の HMAC とし、名前の重複や名前なしで別の人の入力を見せない。規約への同意は残さず、戻ったらあらためて同意する。登録できたとき・「やめて戻る」で消す。30 分で切れてログインし直したあと、`/host/start` に戻ると入力が元に戻る。
- 足りないものは、押したときに、欄の下に名指しで言い（「掲載名を入れてください」など）、最初の欄へ移る。ボタンを押せなくして黙らない。
- 規約が新しくなったとき（`TERMS_CHANGED`）は専用の文と「画面を読み込み直す」。版の文字列（`host-registration-…`）は画面に出さない。
- 登録できたら、モックの 13 に沿って「登録しました」「体験のページを作る」（主）と、「メールを確認してください　◯◯ に送りました。もう一度送る」（設定 › 通知と同じ依頼）を出す。
- ふつうのログインで未登録のときの画面（`/host/auth/error?reason=unregistered`）はモックの 12：ブランドの帯、「このアカウントは、ホストに登録されていません」、「いつもと別の方法（LINE・Google・メールなど）で入っていませんか。」、「別の方法でやり直す」（主）、「はじめてなので、登録する」（枠線）、問い合わせ。未登録のメールの有無は、この画面から外に分かる文・状態コードにしない（そのログインのアカウントのことだけを言う）。
- ログインの画面（`/host/auth/sign-in`）と起動画面（`/host/launch`）には、flag が ON のとき「はじめての方」と「ホストとして登録する」（枠線。主ボタンはログインの1つだけ）を出す。flag が OFF のときは、今までの「ホストになるには」。
- アカウント画面の下に「やめたいとき」（決定 K。保存の期間は書かない）。#942 で、メンバーが抜ける・OWNER が閉じる前に片付けるものの一覧に置き換えた（[host-closure.md](host-closure.md)）。アカウントを消すのは、まだ事務局へ連絡する。
- ホスト規約のページは、版の文字列（`host-registration-…`）を見せず、改定日（「2026年11月30日 改定」。`hostTermsRevisedLabel`）で言う。版は同意の記録と API の照合にだけ使う。

## 連絡先の確認メール（#890）

登録がつくる確認の依頼は、メールの `payload` に `purpose: "registration"` を持つ（migration は使わない）。メールは「ホスト登録ありがとうございます：連絡先の確認」。「ホスト登録ありがとうございます。下のボタンで連絡先を確認すると、体験のページを公開できます。」で、設定 › 通知で依頼したものは今までの「通知の宛先の確認」のまま。リンクは **24 時間**、1 回だけ（保存は 48 時間）。送信は 1 人 1 時間 5 通まで、他人のアドレスは確認の前には宛先にならない。確認できたら「体験のページへ」進む。

## ホスト規約

`apps/web/src/lib/host/host-terms.ts` の `HOST_TERMS_VERSION`（いまは `host-registration-2026-11-30-v2`）と、`/host/terms`（flag OFF なら 404）。内容は、公開前の審査が無いこと・事後に止められること、掲載内容の正確さと権利はホストの責任、手数料は予約の受付を始めるときに選ぶプラン、個人情報の扱い、禁止事項。

登録の規約は [#700 の了承記録](https://github.com/niho-life/niho-experience/issues/700#issuecomment-7239940957) に基づく。販売開始の同意は [正式版の販売条件](experience-sales-terms.md) に従って別に記録する。

販売受付は [独立販売10%とNIHOサポート15%](experience-sales-plans.md) の条件に従う。独立は本人のStripe口座を決済に使い、サポートはホストがStripeの販売用アカウントを作らずに始められる。サポートではNIHOが旅行者と契約し、ホストには開催契約・報酬・月次支払の条件を別に提示して同意を記録する。規約の確定と段階5の開放は [#507](https://github.com/niho-life/niho-experience/issues/507) の受入に従う。

## 連絡用アドレスの確認とページの公開（`NOTIFICATION_ADDRESS_REQUIRED`）

ホストにオーナーがいて、そのオーナーの誰にも、ホスト宛てのメールが届く宛先が無いあいだは、ページを公開できない（`publishPage`・`openBooking`・従来の `publish` のどれでも）。登録で入れたアドレスは、確認のメールのリンクを開くまで宛先に数えない。判定は `packages/experience-store/src/host-mail-shared.ts` の `HOST_MAIL_DESTINATION_READY`（メールの宛先を決める SQL と同じ条件）を 1 か所に置き、メールの受け手の選定と `ownerMailDestinationMissing`（この検査）の両方が読む。全ホストに「次のページ公開の操作から」適用する（オーナーが 1 人もいないホスト、つまり事務局が代理で登録して NIHO が販売者になるものには、通知する相手がいないので適用しない）。いま公開中のページは止めない。体験一覧の「公開までの道のり」には、この理由が残っているときだけ「連絡用メールアドレスの確認」の行が出て、設定 › 通知へ行く。

## 入口の案内

flag ON のときは日英の公開入口と、未登録アカウントの案内（`HostRegisterPrompt` と `/host/auth/error`）から `/host/start` に進める。旧 `/host/register` も同じ入口に転送する。flag OFF のときは掲載の相談を案内する。

## ローカルで画面を見る（プレビュー）

`EXPERIENCE_API_MODE=mock`（既定）で、`HOST_CONSOLE_ENABLED=true`・`EXPERIENCE_HOST_NIHO_LOGIN_ENABLED=true`・`EXPERIENCE_HOST_SELF_REGISTRATION_ENABLED=true` を付けて起動し、`/host/auth/mock-login?mock=unregistered`（または `/host/auth/login?intent=register`）を開くと、合成の NIHO アカウント（表示名「森 ゆき」）で `/host/start` に着く。登録を押すと、何も保存せず、合成のホストを選んだ互換入口を経て体験へ進む。

## 1 人で複数のホスト（段階 2c、#709）

- すでにオーナーの人も、`/host/start` と `POST /host/api/registration` でホストを足せる。上限（`HOST_PROVIDER_OWNER_LIMIT` = 30）はストアの `owner-limit-reached`（409 `OWNER_LIMIT_REACHED`）が決める。web は数えて止めない。
- 入口は「あなたのアカウント」の「所属している提供者」の下の「ホストを追加」。`EXPERIENCE_HOST_SELF_REGISTRATION_ENABLED` が ON で Experience のセッションのときだけ出る。30 件持っていたらボタンの代わりに「ホストは 30 つまでです。」と出す（出し分けのための数えで、判定ではない）。
- 登録できたら、新しいホストを選んだ互換入口（`/host/home?providerId=<新しいホスト>`）へ移り、公開前のオーナーとして体験へ転送する（`?providerId=` は途中で「選んでいるホスト」の cookie に入り、URL から外れる。#964）。
- ホスト画面の client は、いま開いているホストの id を `?providerId=` でホスト単位の API のすべてに付ける（`apps/web/src/lib/host/api-path.ts` の `hostApiPath`）。付けずに 2 つ以上のホストを持つと 409 `PROVIDER_REQUIRED` で、画面は「ホストを選んでください。」と「あなたのアカウント」の一覧への導線を出す。ホストを切り替えると、体験・販売者表示・集合案内などの画面はそのホストで読み直す。
- 選んでいるホストは、ページの URL ではなく cookie（`niho_host_provider`、#964、`apps/web/src/lib/host/chosen-provider.ts`）で覚える。選んでいないときは、名前の順で先頭のホストを開く。開けないホストの値（抜けたホスト、ほかのアカウントの選択）は無視して、その前に選んでいたホスト（無ければ先頭）を開く。ログアウトで消す。開いているホストは、ヘッダーとスマホの切り替えで選ばれた状態で見え、画面はそのホストの id を API に明示して送る（cookie では決めない。暗黙に別のホストへ落ちることはない）。毎回ホストを選ばせる画面にはしない（ブックマークやアプリから開くたびに選ばせると手間が増えるため。どちらのホストも本人がオーナーで、API は毎回所属を確かめる）。
- `?providerId=` 付きのリンク（メール・通知・招待・ログイン後の戻り・ブックマーク・ホストの切り替え）は、proxy が cookie に入れ、`providerId` だけを外した URL へ移す。それまでの選択は「前の選択」に残すので、開けないホストのリンクで選択は失われない。そのリンクで開いたページだけが「指定されたホストを開けませんでした」と言う。ホスト画面の API に、開けないホストの id が明示されたときは、今までどおり開けなかったことを返す。
- ヘッダー・ドック・メニュー（レイアウト）は、画面の中の移動では描き直されない。各ページが、描かれるときに自分のホストをフレームへ知らせる（`withShownHost`）ので、別のタブでホストを切り替えたあとに移ったページでも、フレームはそのページのホストになる。
