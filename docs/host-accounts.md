# ホストのアカウント（NIHO アカウント）

> 2026-11-27: NIHO user ID を人の共通 ID とし、LINE・メールなどのログイン方法は NIHO が管理する（[ADR 0004](adr/0004-niho-account-login.md)、Epic [#591](https://github.com/niho-life/niho-experience/issues/591)）。Experience の `hst_` ホストアカウント・権限・セッションはそのまま保つ。この文書の Experience 独自メールリンクは移行中だけの経路で、画面には出さない。#594〜#597 の本番受入と既存ホストの移行が済んだら #598 で撤去する。NIHO アカウントのメールログインは撤去しない。

[ADR 0003](adr/0003-experience-independence.md) の 2・3 段目（[#456](https://github.com/niho-life/niho-experience/issues/456)）。`/host` に、NIHO アカウントの代わりに Experience 自前のホストアカウントでログインし（2 段目）、受取口座の判定を Stripe への直接照会と Experience での利用同意で行う（3 段目）。フラグ `EXPERIENCE_HOST_ACCOUNTS_ENABLED`（既定 OFF）。OFF の間は今までの「NIHO でログイン」と NIHO の Connect projection のまま変わらない。Store は migration `0064`（`HostAccounts`）と `0065`（ホストアカウントの販売者・`ProviderPayoutAccountConsents`）。

## NIHO アカウントでのログイン（Epic #591、#593・#594）

フラグ `EXPERIENCE_HOST_NIHO_LOGIN_ENABLED`（既定 OFF）。`EXPERIENCE_HOST_ACCOUNTS_ENABLED`・DB（migration `0083`）・`NIHO_EXPERIENCE_HOST_COMMON_CONTRACT_AUDIENCE` が前提（http）。ON の間、`/host/auth/sign-in` は見出し「ホストのログイン」とボタン 1 つ「NIHO アカウントでログイン」だけになり、メールのフォームは `?method=email`（と、再ログインを求める `reauth=1`）に残る。メールの route（`/host/auth/email`・`/host/auth/open`）はそのまま動く。

1. `GET /host/auth/login`：すでにログイン済みなら NIHO へ行かず、戻り先（招待・許可した `returnTo`・ホーム）へ。そうでなければ PKCE の verifier・state・戻り先を暗号化した 10 分の cookie（`__Secure-niho_host_login`、Path=/host/auth）に置き、NIHO の `/connect/niho-experience`（`v`・`challenge`・`state`・`origin`・対象 `audience=host`）へ送る。対象のパラメータ名は NIHO の契約（niho-coliving/niho-app#20306）に合わせる（`niho-auth.ts` の `NIHO_CONNECT_AUDIENCE_PARAM` の 1 箇所）。戻り先は `/write` 系・招待・設定 › 受取口座だけ（`hostReturnPathOrNull`）。
2. NIHO から `/host/auth/callback?code&state`：state を照合 → code を交換（`exchange`）→ Host v1 `identity` で NIHO user ID（Experience のサービス ID トークンを添える）→ `HostAccountIdentities.startSessionForNihoIdentity`（結び付け済みで `ACTIVE` の `hst_` のときだけ、Experience のセッションを開く）→ **結果にかかわらず**、NIHO の接続をすぐ解除（`DELETE /api/auth/app-connections/{id}`、理由なし）。NIHO のトークンは cookie にも DB にもログにも残さない（`niho-login.ts`）。
3. セッションは上の「cookie」の表と同じ（`__Host-niho_host_account_session`・Path=/）。`/host` と `/write` の両方に届く。このブラウザの前のセッションは失効させる。`authenticated_at` は、NIHO にログインした時刻（`exchange` の答えの `authTime`。niho-coliving/niho-app#20305）。戻った時刻より後（時計のずれ）なら戻った時刻にする。**`authTime` が無い・読めないときは、セッションを作らず、結び付けも招待の消費もしない**（fail closed。`/host/auth/error?reason=unverified`、設定では `?niho=unverified`、招待では `invite-unavailable`）。NIHO の接続は、そのときも解除する。時刻が分からないと、「直近のログインか」も、URL から外せる `max_age` の再認証も判定できないため。NIHO 側（niho-coliving/niho-app#20317）は web の接続先で常に `authTime` を返す。

### セッション中のNIHO状態確認（#627）

- `EXPERIENCE_NIHO_ACCOUNT_STATUS_CHECK_ENABLED`（既定OFF）が有効なとき、`/host` と `/write` でNIHOに結び付いたExperienceセッションを使う際、前回の状態確認から15分以上経っていればNIHOに現在状態を聞く。確認時刻は各サーバーセッションに保存する。Writer専用アカウントも`host_account_identities.linked_via='WRITER'`で同じ扱い。
- NIHOの応答が`active`なら続行する。`inactive`または`unknown`なら対象NIHO IDの全ホスト・Writer・旅行者セッションを失効し、結び付け・アカウント・記事・予約などのデータは残す。復帰してNIHOへログインすると既存の結び付けを再利用できる。
- `merged`では`host_account_identities`と`traveler_accounts`の現在IDを統合先へ移す。過去の`host_account_identity_events`は統合元と先を追記で記録し、記事・写真・公開版などの`hst_`作成者IDや他の監査履歴は更新しない。旅行者の`trv_`と予約データも同じまま。
- 統合先に別の有効なホストまたは旅行者の結び付けがある場合、その衝突する結び付けは移さず、該当する旧IDセッションを失効させる。NIHO user IDをログに出さず、運営向けログに衝突種別を記録して手動照合を求める。
- API・OIDC・時間切れ・不正応答ではセッションを失効させず、確認時刻も進めない。次の利用時に再試行する。状態API契約 `experience-niho-account-status-api` v1.0.0 はniho-app #20988 / PR #21003のHost common contract v2.2.0に合わせた提案で、NIHOのmerge・stg配備・受入までflagを開かない。

失敗は `/host/auth/error?reason=` の固定の理由だけを運ぶ。`expired`（10 分の cookie が切れた）・`state`・`denied`（NIHO で取り消した）・`rejected`（code が無効・期限切れ、`identity` が 4xx）・`unavailable`（NIHO や DB に届かない、`identity` の形が違う）。NIHO の障害は「権限がない」と断定しない。

- `unregistered`：通常のNIHOログインで、そのNIHOアカウントに結び付いたホストアカウントが無いとき（運営が登録した人と別の方法で入ったときが多い。NIHOはLINE・Google・Appleをメールの一致で統合しない）。一般ログインでは「このアカウントは、ホストに登録されていません」と案内し、Experienceのデータには触れない。商品運営者の招待から来た場合だけは例外で、招待の有効性を保ったままページへ戻り、本人が「参加する」を押した時点で商品限定の最小アカウントを作る（詳細は[商品限定運営者](product-operators.md)）。
- `suspended`：結び付いたホストアカウントが停止中。運営への問い合わせを案内する。

preview（mock）は合成の NIHO を往復する：`/host/auth/login` → mock-login → ホーム。`?mock=unregistered` は未登録の案内で終わる。

### あなたのアカウント › ログイン（#595）

メニューの「あなたのアカウント」（`/host/account`）にある。旧 `/host/settings?section=account` は `/host/account` へ送られる（`providerId` と `niho` だけ引き継ぐ）。

ホストアカウントの自分のセッションだけ（`EXPERIENCE_HOST_NIHO_LOGIN_ENABLED` が ON のとき）。「NIHO アカウント」の行に、結び付けの状態（結び付け済み／結び付けていません）、結び付けた日と最後のログインの日（NIHO user ID は出さない）、「NIHO アカウントを結び付ける」、「結び付けを解除する」（開いて確かめてから「解除する」）が出る。フォームは JavaScript なしの POST（`/host/api/niho-identity`、同一 origin だけ）で、結果は 303 で `設定 › ログイン情報` へ戻り、`?niho=` が結果を言葉で出す（`niho-identity.ts`）。

- **結び付け**：30 分以内にログインしたセッションが要る（古いと、メールのリンクで入り直して設定へ戻る。まだ何も結び付いていないので NIHO では入り直せない）。そのうえで NIHO へ送り（PKCE・`audience=host`・`max_age=300`）、戻ったら、開いているセッションのホストアカウントに、いま確かめた NIHO アカウントを結び付ける（`linkNihoIdentity`、証明は「セッションの直近のログイン」と「NIHO の直近のログイン」）。新しいセッションは開かない。NIHO アカウントがほかのホストアカウントに結び付いている（`identity-in-use`）、このホストアカウントに別の NIHO アカウントが付いている（`account-has-identity`）ときは断り、監査に残す。
- **解除**：30 分以内のログインが要る。移行中は Experience のメールログインが有効な場合に限り、解除後もその方法で再ログインできる（`EMAIL_SIGN_IN_AVAILABLE`）。#598 でメール経路を止めた後は、他の NIHO ログイン済み方法が無くなる解除を拒み、理由を出す。いまのセッションはそのまま続く。
- **再ログイン**：受取口座の同意・取り消し、Stripe ダッシュボードを開く、結び付けと解除は、`HOST_ACCOUNT_LIMITS.recentAuthenticationMinutes`（30 分）以内のログインを見る（意味は変えない）。古いとき、結び付いた NIHO アカウントで入るホストは NIHO で入り直す（`/host/auth/login?reauth=1&returnTo=…`、`max_age=300`。戻ると新しいセッションの `authenticated_at` は戻った時刻で、前のセッションは失効する）。結び付けていないホストは、移行中に限りメールのリンク（受取口座）を使える。Stripe ダッシュボードには Stripe 自身のログインを使う。`max_age` は NIHO の接続 URL の再認証の指定（niho-coliving/niho-app#20305）で、NIHO に再ログインを促すためだけに使う。**「直近か」の判定は Experience が、`exchange` の `authTime` から自分で行う**（URL の値はブラウザの持ち主が書き換えられるため）。結び付けも、NIHO の `authTime` が 30 分以内であることを Store が確かめる。
- 公開の直近ログイン（ADR 0004 §6）は、いまの公開 API にはまだ 30 分の検査が無い。入れるときは同じ判定（`recentlyAuthenticated`）と再ログイン（`reauthenticationHref`）を使う。

### 招待リンク（#596）

運営（ops）が、登録した `hst_` を NIHO アカウントに結び付ける 1 回限りの招待を出す。新しい OWNER・既存の OWNER（メールのリンクで登録した人）・共同ホスト（COHOST。`docs/host-team.md`）は、どれも同じ手順。migration `0084`（`host_account_invitations`、`HostInvitations`）。

メンバーの招待（#636。OWNER が相手のメールアドレスへ COHOST の招待を出す）は、別の表（`provider_team_invitations`、migration `0088`）・別の入口（`/host/auth/team-invite`）・別の cookie だが、同じ作り（トークンは fragment、最初に開いたブラウザに限る、1 回、7 日）。ホストアカウントが無い人にも出せる。詳細は [ホストチーム](host-team.md)。

1. ops が `provision-host-account.mjs` で招待を作る（下の「登録（ops）」）。招待は**メールの送信待ちの行**で、トークンは作らない。ops はリンクを持たない。
2. メール job（毎分）が `listPendingInvitations` → `issueInvitationLink` でトークンを 1 回だけ作り、登録のアドレスへ `${SITE_URL}/host/auth/invite#t=<token>` を送る（日本語。有効期限・1 回・最初に開いたブラウザで続ける旨）。送信に失敗した同じトークンは送り直さない（ops が招待し直す）。
3. `GET /host/auth/invite`（トークンは fragment。script が読んですぐ消し、同じパスへ POST）→ `POST /host/auth/invite`：最初にリンクを開いたブラウザに結び付く（そのブラウザの cookie `__Secure-niho_host_invite`＝32 バイトの乱数、Path=/host/auth、7 日、の SHA-256 を保存）。同じブラウザなら開き直せるし、招待し直したあとの新しい招待も同じブラウザで開ける（使い済み・置き換えの招待は値を持ったまま履歴になり、値を占有しない）。別の招待がその値を持っている共有ブラウザでは、新しい値で開き直す。成功なら 204 で、ページが `/host/auth/login?invite=1` へ進む。使えないリンクは 400 と理由で、ページが `/host/auth/error?reason=` へ送る：`invite-expired`（期限切れ、または新しい招待に置き換えられた）・`invite-used`（使用済み）・`invite-browser`（別のブラウザ）・`invite-invalid`（不明）。それぞれ次にすることを案内する（期限切れ・別ブラウザは運営に新しい招待を依頼）。
4. `/host/auth/login?invite=1`：招待の cookie があるブラウザだけ、NIHO へ進む（再認証の指定なし）。戻ったら `acceptInvitation`（招待を持つブラウザの cookie が戻ってくること、NIHO user ID）が、**同じ transaction で** NIHO アカウントをその `hst_` に結び付け（経路 `INVITATION`）、招待を使い済みにする。続けて `startSessionForNihoIdentity` でセッションを開き、NIHO の接続をすぐ解除する。ほかの `hst_` に付いている NIHO アカウント（`invite-in-use`）、すでに別の NIHO アカウントが付いている招待先（`invite-has-identity`）は断って記録し、**招待は使えるまま**（正しい NIHO アカウントでやり直せる）。結び付け後にセッションだけ開けなかったときは、結び付けは残り、ホストは「NIHO アカウントでログイン」で入れる。
- 招待は 1 つの `hst_` に 1 つだけ開く（新しく作ると前の未使用の招待は置き換わり、前のリンクは `invite-expired`）。NIHO アカウントがすでに結び付いている `hst_` には作れない（先に解除する）。有効期限は 7 日。行は消さない。
- メールで作った記事・写真・公開版・同意・販売者は、`hst_` を変えないので変わらない（統合テストで、結び付けの前後で membership・アカウントの行・提供者一覧が同じことを確かめている）。URL・公開履歴も変わらない。
- 既存の OWNER の移行：`invite` で招待し、OWNER が招待のメールから NIHO にログインする。移行後の通常ログインは NIHO アカウントを使う。#598 で Experience 独自のメール経路を撤去した後の復旧は、運営が招待を再発行する。

結び付けの Store（`HostAccountIdentities`、migration `0083`）は `packages/experience-store/README.md`。1 つの `hst_` に有効な NIHO user ID は 1 つ、同じ NIHO user ID は 1 つの `hst_` だけ。結び付け・解除・拒否は `host_account_identity_events` に残る。設定での結び付け・解除と再ログインは #595、招待リンクと既存 OWNER の移行は #596。

自分でホスト登録する Store（#707、migration `0093`。画面と flag `EXPERIENCE_HOST_SELF_REGISTRATION_ENABLED` は #708 以降）：`HostAccountIdentities.registerHostSelf` は、まだどの `hst_` にも結び付いていない NIHO アカウントから、メールの無い `hst_`（`linked_via='SELF_REGISTRATION'`）・ホスト・オーナー・本人が同意した公開名（`consent_source='OWNER'`）・規約の同意の記録・確認待ちの連絡用アドレス・セッションを 1 transaction で作る。`registerHostSelfForAccount` は既存の `hst_` にホストを足す。1 つの `hst_` が有効なオーナーになれるのは 30 件まで（`HOST_PROVIDER_OWNER_LIMIT`。`grantProviderOwnerIn` が owner lock の下で数え、DB の trigger も守る）。入力したメールは確認が済むまで宛先にならず、`login_email` にも保存しない。掲載名は NIHO（単語として）・事務局を含められない（Admin の登録には適用しない）。

## 流れ

1. 「メールでログイン」（`/host/auth/login` は `/host/auth/sign-in` へ送る）でメールアドレスを入れる。
2. `POST /host/auth/email`：同一 origin だけ。32 バイトの乱数を link cookie に置き、その SHA-256 を付けて `requestLogin` を呼ぶ。応答はアカウントの有無・停止・回数制限にかかわらず同じ（303 で「メールを確認してください」）。アドレスの形が違うときだけフォームに戻す。アドレスはログに出さない。
3. メール job（毎分）が `listPendingLoginRequests` → `issueLoginLink` でトークンを 1 回だけ作り、`${SITE_URL}/host/auth/open#t=<token>` を送る（日本語、15 分、「リンクは、リクエストしたブラウザで開いてください」）。送信に失敗した同じトークンは送り直さない。ホストがもう一度リクエストする。
4. `GET /host/auth/open`：インラインの小さな script が fragment からトークンを読み、すぐに `history.replaceState` で消し、同じパスへ POST する（`referrerPolicy: same-origin`。ページ自体は `Referrer-Policy: no-referrer`・no-store・noindex）。
5. `POST /host/auth/open`：link cookie の SHA-256 で `consumeLogin`。成功ならセッション cookie を置き、link cookie を消し、このブラウザの前のセッションを失効させて 204 を返し、ページが互換入口 `/host/home` へ移る（役割と公開状態から予約・体験・カレンダー・メニューのいずれかへ転送。読めないリダイレクトに cookie を載せず、ふつうの応答で置くため）。使えないリンク（期限切れ・使用済み・別のブラウザ）は 400 と理由で、ページが `/host/auth/error?reason=link`（理由と「新しいリンクを送る」）へ移る。

ログアウトは store のセッションを失効させ、その端末の push を止め、cookie を消す。NIHO アカウントでのログインでは、戻ってくるホストの印（`__Host-niho_host_returning`）も消す。印があるブラウザは、セッションが切れた後にホストの画面を開くと、自動で NIHO のログインを始める（#632、ADR 0004 §4）。`/host/auth/refresh` は何も回さず成功を返す（セッションを読み直し、アイドルの期限を `HostSessionKeeper` に返す）。

## cookie

| cookie | 値 | 属性 |
| --- | --- | --- |
| `__Host-niho_host_account_session` | store のセッショントークン（そのまま。DB にはハッシュだけ） | HttpOnly・Secure・SameSite=Lax・Path=/・Max-Age はセッションの絶対期限まで |
| `__Secure-niho_host_link` | link の結び付け用の乱数（DB には SHA-256 だけ） | HttpOnly・Secure・SameSite=Lax・Path=/host/auth・15 分。ログイン成功で消す。15 分以内の再リクエストは同じ値を使う（先に送ったリンクも開ける） |
| `__Secure-niho_host_return` | ログインし直しを求めた画面（設定 › 受取口座だけ）の path を base64url で | HttpOnly・Secure・SameSite=Lax・Path=/host/auth・15 分。`next` 付きのリクエストで置き、無いリクエストとログイン成功で消す。読むときも許可した path か確かめ直す |

フラグ ON の間、NIHO の session cookie は読まない（`/host/api/*` の NIHO 中継・NIHO の callback も 404）。

## 制限

- リンク：15 分・1 回・リクエストしたブラウザだけ。アドレスごとに 1 時間 5 回・30 秒間隔（store）。
- セッション：アイドル 14 日・最長 30 日（store）。権限は毎回 `provider_memberships` から読む。
- IP ごとの制限は**まだ無い**。checkout の IP 制限（`booking_checkout_ip_buckets`・`EXPERIENCE_CHECKOUT_IP_HMAC_KEY`）は checkout 専用の表と鍵で、流用すると回数が混ざる。必要なら専用の表と鍵を足す（別の変更）。
- Stripe ダッシュボードを開く（`/host/api/stripe-login`）は、30 分以内にリンクでログインしたセッションだけ。古いときは Stripe 自身のログインへ送る。

## 提供者と権限

- `loadHostProvidersFresh()` は store の `listProviderMemberships`（有効な OWNER・EDITOR）だけを読む。NIHO の Host v1 は呼ばない。NIHO の販売者 profile は要らない（名前は profile があればその名前、無ければ提供者 ID）。
- `ProvidersLoad.nihoUserId` と `HostProvider.nihoUserId` には、ホストアカウント ID（`hst_` + 32 桁）が入る。`*_niho_user_id` 列も同じ（ADR 0003「移行」）。
- push の購読は NIHO の connection ID の代わりにセッションの `sessionRef`（UUID）を `host_push_subscriptions.connection_id` に入れる。列は text（1〜256 字）なので migration は要らない。
- 端末のログアウト（参照 ID での失効を含む）はその端末の購読を、全端末のログアウトとアカウントの停止はその人の全購読を、セッションの失効と同じ transaction で消す。配信先の抽出も、ホストアカウントが `ACTIVE` のときだけ数える（停止の後に残った購読にも届けない。予約の通知はゲスト名を含むことがある）。
- 招待画面の「メールでログイン」は、招待の ID を戻り先（`next`）として持ち、開いたリンクが招待画面へ戻す。戻り先は 設定 › 受取口座 と `/host/invitations/<UUID>` だけを許す。

## 受取口座と公開の判定（3 段目）

公開・下書き・編集・停止・再開、販売者情報（`/host/seller`）、ホスト紹介は、どれも `publicationHostBoundary` を通る。ホストアカウントでは NIHO を一切呼ばない。

| 判定 | 出どころ |
| --- | --- |
| 本人 | セッションのホストアカウント（`hst_`） |
| 販売者 | そのアカウントが有効な OWNER である提供者（`?providerId=` で選んだ 1 つ。1 アカウントは 30 件まで持てる。指定が無く 2 つ以上なら `409 PROVIDER_REQUIRED`、属さない id は `403`、不正な id は `422`。画像の `previewUrl` にも `providerId` が入る）と、その提供者に Admin/ops が登録したホストアカウント用の販売者 profile（`ExperiencePublicationRepository.currentHostAccountSellerProfile`）。無い → `403 FORBIDDEN`、選んだホストを渡すので `SELLER_PROFILE_AMBIGUOUS` にはならない、profile が無い（または NIHO 用の profile）→ `409 SELLER_SETUP_REQUIRED` |
| `accountUsable` | ホストアカウントが `ACTIVE` か |
| `connectReady` | Stripe へ直接照会（`retrieveConnectedAccount`、プラットフォームのキー）。profile の口座で、決済・入金が有効、登録情報の提出済み、国が JP、通貨が JPY |
| 支払いの同意 | Experience の利用同意（下）。版が `EXPERIENCE_PAYOUT_ACCOUNT_CONSENT_VERSION` と同じで、profile の口座に対するものだけ |
| 販売者名・参照・口座 | profile（`sellerDisplayName`・`sel_` の参照・`stripeConnectAccountRef`） |

判定は今までと同じ 5 分の snapshot（`provider_publication_readiness`）に入り、Store の公開の検査（`OWNER_NOT_CURRENT`・`ACCOUNT_NOT_USABLE`・`CONNECT_NOT_READY`・`PAYMENT_REUSE_CONSENT_REQUIRED`・`SELLER_MISMATCH`・`CONSENT_OUTDATED`）はそのまま使う。

- **失敗したとき**：Stripe や同意を読めないときは、先に「口座が使えない・同意なし」の snapshot を書いてから `502 READINESS_UNAVAILABLE` を返す。前の成功を 5 分の間に使い回さない（Admin の代理公開も）。Stripe がこのプラットフォームに口座を見せない（`unreachable`）ときは、公開で `CONNECT_NOT_READY` になる。照会の結果はキャッシュしない。
- 公開 API はこの方式では NIHO の audience を要らない。代わりに `EXPERIENCE_PAYOUT_ACCOUNT_CONSENT_VERSION` と `EXPERIENCE_STRIPE_PLATFORM_SECRET_KEY` が要る（両方の flag が ON だと、無ければ起動しない）。

### 販売者の参照（`seller_niho_account_ref`）

ホストアカウント用の販売者は、NIHO の path key（`legacy_provider_id`）を持たない（`0065` で NULL を許した）。`seller_niho_account_ref` には、登録のときに 1 度だけ作る提供者ごとの参照 `sel_` + 32 桁の 16 進を入れる（人ではなく事業者を指す）。

- 商品・公開版・snapshot はこの参照を写すので、通常の操作では変わらない。**OWNER が替わっても参照は変わらず**、既存の商品と公開版は `SELLER_MISMATCH` にならない。
- 形が NIHO の user ID とも `hst_` とも違う。DB の CHECK は「NIHO の key が無いなら `sel_` の参照」だけを許す。NIHO 用の登録（`provision-host-seller.mjs`・`register-site-sale.mjs`）は `hst_`・`sel_` の形を NIHO の user ID として受け付けない。
- OWNER の判定：NIHO 用の販売者は今までどおり「参照 = OWNER の NIHO user ID」。ホストアカウント用の販売者は「有効な OWNER で、`ACTIVE` のホストアカウント」。販売者情報（`ownerSeller`・公開の表示）とホスト紹介の公開の表示はこの両方を受け付け、それ以外（EDITOR、同じ提供者の NIHO user の OWNER、NIHO 用の販売者を持つ提供者のホストアカウント）は拒む。NIHO ログインの照会（`listHostProviders`・`currentOwnerSellerProfile`・`ensureMappedOwnerMembership`）はホストアカウント用の販売者を見ない。

## 受取口座の利用同意

OWNER が設定 › 受取口座で、登録された口座で提供者の Experience の売上を受け取ることに、版付きで同意する（`provider_payout_account_consents`）。NIHO 側の再利用同意（niho-app #19864）は使わない。

- 同意・取り消し・読み取りは、その提供者の有効な OWNER で `ACTIVE` のホストアカウントだけ。口座は profile に登録されたもの（ブラウザから口座 ID を受け取らない。フォームの末尾 4 文字は「表示したものと同じか」の確認だけ）。
- 有効な同意は提供者ごとに 1 つ（部分 unique index と提供者ごとの lock）。同じ OWNER・口座・版なら何もしない。版・口座・OWNER が違えば、前の同意を取り消して新しく記録する。行は消さず、同意の履歴になる（同意・取り消しの時刻と操作したホストアカウント）。
- 数えるのは、取り消されていない・profile の今の口座・同意した人が今も有効な OWNER、の同意だけ。**OWNER が替わったら**（前の OWNER の権限が終わったら）新しい OWNER がもう一度同意する。それまで新しい公開と再開は止まる（公開中のものは続く）。Admin/ops が口座を替えたときも同じ。
- **取り消すと**、同じ transaction で提供者の公開中の体験をすべて止め（「公開を止める」と同じ。再開には同意が要る）、snapshot の支払いの同意を外す。すでに入った予約はそのまま。
- 版は `EXPERIENCE_PAYOUT_ACCOUNT_CONSENT_VERSION`（`PUBLICATION_CONSENT_VERSION` と同じ形）。**文言を変えたら版を上げる**。版が変わると、それまでの同意は「同意の内容が変わりました」になり、新しい公開と再開には同意し直しが要る。

### 同意文（2026-11-07 承認）

オーナーの本番反映指示と、各種承認を担当者へ委ねる指示（[#456](https://github.com/niho-life/niho-experience/issues/456)、2026-11-07）に基づき、下記の文言で進める。本番の版は `experience-payout-account-2026-11-07-v1`。これは文言の承認であり、各提供者の口座の利用同意は、その提供者の OWNER がログインして記録する。

> ｛提供者名｝が NIHO Experience で販売する体験の売上は、Stripe の口座（末尾 ｛4 文字｝）で受け取ります。売上からは、販売条件に示す Stripe の決済手数料と NIHO の手数料が差し引かれます。この同意を取り消すと、公開中の体験は止まり、新しい公開と販売はできなくなります。

チェックボックス「上の内容を確認し、この口座で売上を受け取ることに同意します」に印を付けて「同意する」。コードの文言は `apps/web/src/host/payout-account.ts` の `payoutAccountConsentText`。

### 直近のログイン

同意と取り消しは、30 分以内にリンクでログインしたセッションだけ（`HOST_ACCOUNT_LIMITS.recentAuthenticationMinutes`、Stripe ダッシュボードを開くのと同じ）。古いときは `/host/auth/sign-in?reauth=1&next=…` へ送り、理由を表示してメールのリンクを送る。`next` は設定 › 受取口座（`providerId` だけ付けられる）以外を受け付けない（`hostReturnPathOrNull`）。行き先は link cookie の横の `__Secure-niho_host_return`（Path=/host/auth・15 分・HttpOnly）に置き、リンクのページがそこへ戻す。ログインし直すと、このブラウザの前のセッションは終わる（その端末の push も止まるので、必要なら設定 › この端末で入れ直す）。

フォームは JavaScript なしの POST（`/host/api/payout-account-consent`、同一 origin だけ）。結果は 303 で受取口座へ戻り、`?payout=` が「記録しました」などを表示する。

### 画面

- 設定 › 受取口座：口座の末尾 4 文字、Stripe の状態（決済・入金・登録情報・日本・日本円の問題を言葉で）、同意（同意文・チェックボックス・「同意する」、同意済みなら日付と「同意を取り消す」）。profile が無ければ「運営が登録します」。
- 売上：受取口座の注意書きは Stripe の状態から出す（NIHO を読まない）。
- 体験の編集：支払いの同意が足りないときのボタンは「受取口座の同意へ」（設定 › 受取口座）。

### NIHO の名前・写真表示（niho-app#21663 / Experience #792）

NIHO Login contract 1.1.0 の `name` と `picture` は、ホスト画面のログインだけで受け取る。旅行者と記事を書く (`/write`) 入口では要求しない。プロフィール値は表示名・写真としてだけ使い、NIHO 権限、公開プロフィール、メール、監査記録には使わない。Experience は sanitized な値を `host_sessions` にセッション単位で保存し、アカウント単位には保存しない。ログアウト・セッション失効時は履歴行に残さず値をすぐに消し、期限切れ行は通常のセッション掃除で削除する。写真は HTTPS のみを表示し、ブラウザーからの referrer を送らない。新規登録の完了前は、最初のセッションを開くため署名済み HttpOnly cookie に最大 30 分だけ置き、登録後はセッション行へ移す。

**表示の決め方（#859）。** ヘッダーのメニュー・ホストメニュー・アカウント画面・記事を書く画面（`/write`）・メンバーの自分の行は、`apps/web/src/lib/host/account-display.ts` の1か所で名前と写真を決める。名前と写真を別々に、①セッションの NIHO の名前・写真 → ②本人のプロフィール（設定 › プロフィール › あなた。下書きの写真は本人の画面にだけ。ホストの一覧の順に先頭の3つまで読む。自分の ID のプロフィールだけで、ほかの人のものは使わない）→ ③名前「NIHO アカウント」と人のアイコン、の順に最初にあるものを使う。名前が無いときに「アカウント」を名前として入れず、頭文字「ア」も出さない。メールアドレスは名前の代わりにも別項目にも出さない（メールらしい値は名前にしない）。写真が読めないときは頭文字、名前も無ければ人のアイコン。プロフィールの読み取りが失敗しても画面は開く。ログインし直さなくても、本人のプロフィールがあれば古いセッション（NIHO の名前・写真を持たない最長30日分）にも出る。

セッションに名前・写真が入る経路：NIHO のログイン（旧 app-connect と ID トークンの両方）、記事だけの人の最初のセッション、体験・チームの招待の受諾、業務担当の招待の受諾、新規登録。メールのリンクのログインは NIHO を通らないので入らない。旧 app-connect の応答は入口を問わず受け取るため `/write` から入ったセッションにも入れる。ID トークンの経路は `/write` では `profile` を要求しない（`openid` のまま）。旧 app-connect の `user.iconImage` は文字列、またはアップロード画像（`signedUrl`・`thumb.signedUrl`、期限つきの署名 URL）のどちらも読む。署名 URL は期限が切れたら読めなくなる。そのため、セッションの写真が署名 URL のように期限つきのときは、本人のプロフィールも読んで、その写真を後ろに持つ（`HostAccountDisplay.fallbackIconUrl`）。表示は NIHO の写真 → 読めなければ本人のプロフィールの写真 → 頭文字（名前が無ければ人のアイコン）の順で、画面を開いたあとに切れた場合も同じ。期限の無い URL のときは、プロフィールを読まない。保存する前に、写真の URL は保存先の上限（1024 文字）を正規化したあとの長さでも確かめ、超えるものは写真なしとして扱う（ログインは続く）。写真の URL はログ・エラーの文に出さない。

「NIHO アカウントを管理」は設定済み `nihoWebOrigin/account` を開く。NIHO と結び付いた状態や解除操作は画面に出さない。

2026-11-30 の本番 read-only 集計では ACTIVE な `hst_` の未連携アカウントは 0 件だったため、未連携専用の画面行は設けない。利用者がログインできなくなった場合は、運営が該当ホストへ招待リンクを再発行し、本人の NIHO アカウントで受け取ってもらう。通常の招待手順は「招待リンク（#596）」を参照する。メッセージ詳細の相談先は `info@niho.life`（件名「NIHO Travel ホスト」）。

## ホスト本人による登録

[ADR 0005](adr/0005-host-self-registration.md) と [登録画面とAPI](host-self-registration.md) に従う。日英の公開入口から NIHO の本人確認を経て、ホスト名・OWNER・規約同意・連絡用アドレスを Experience が保存する。メール確認後に原稿の公開へ進める。独立販売では予約受付までに自分の Stripe 口座をつなぐ。NIHOサポートの登録と受付はホストの販売用 Stripe 口座なしで進められ、報酬の受取先は別に設定する。

## まだ閉じているもの

Experience 自前のチーム管理は `EXPERIENCE_HOST_TEAM_ENABLED`（既定 OFF）で独立して有効化する。現在の OWNER が、ops 登録済みのホストを COHOST として追加・解除できる。COHOST は開催枠・予約参照・返信を担当し、本文・料金・公開・金融・チーム管理は OWNER に残す。詳細は [ホストチーム](host-team.md)。旧 NIHO provider operations の flag を有効にする機能ではない。

- **NIHO のユーザーbearerをNIHOへ送る既存機能**は、フラグと同時に ON にできない（起動時に止まる。配備前の検査でも止まる）：`EXPERIENCE_PROVIDER_OPERATIONS_API_ENABLED`、`EXPERIENCE_PROVIDER_PAGES_API_ENABLED`、`HOST_SUPPORT_SETTINGS_API_ENABLED`、`HOST_SUPPORT_HISTORY_API_ENABLED`、`EXPERIENCE_FEE_SUMMARY_API_ENABLED`（Admin と共用）、`EXPERIENCE_HOST_ARTICLE_LINKS_ENABLED`。予約付き対面通訳の`EXPERIENCE_TRANSLATE_API_ENABLED`はHost Accountと併用できる。現在のExperience OWNERと予約所属を照合し、固定audienceのサービスIDトークンでNIHOへ接続する。予約なし対面通訳は別の`EXPERIENCE_TRANSLATE_STANDALONE_API_ENABLED`を使い、Experience Host Accountの現OWNERを要求単位で確認した後、Experience service ID tokenだけでNIHOへ接続する。NIHOにHost Account IDやNIHO user bearerを渡さず、seller profile・Stripe・販売flagも要らない。NIHO側の選別契約・provider mapping・allowlistを先に配備し、stgで権限拒否と2台実機音声の受入が終わるまでこのflagはOFFにする。
- **NIHO ライターとホストの記事連携**（#481）は `EXPERIENCE_NIHO_WRITER_ENABLED` を使う。ホストの現在の `hst_` セッションからサーバーで NIHO identity を解決し、現在の OWNER を照合する。NIHO の host S2S API へはサービス ID トークンで接続する。先に NIHO 側の host S2S API・allowlist と Experience の migration `0086` を配備する。
- 受取専用口座と独立販売用口座の接続は [受取口座と販売プラン](host-payouts.md) のフラグを使う。#712 の本番受入までは、事務局が既存口座を登録する経路を利用する。
- Admin の Google Workspace ログイン、NIHO の app-connect・Host v1・旧ホスト API の撤去は後の段。

## 登録（ops）

最初の OWNER と、必要なら販売者（受取口座）を ops が登録する。入力ファイルはリポの外に置く（例：`scripts/experience/host-account.example.json`）。

```sh
node scripts/experience/provision-host-account.mjs plan <input.json>
node scripts/experience/provision-host-account.mjs register <input.json> --yes
node scripts/experience/provision-host-account.mjs invite <input.json> --yes   # 登録済みのホストを、NIHO アカウントへ招待する
```

NIHO アカウントでのログイン（上の「NIHO アカウントでのログイン」）では、ホストは登録だけでは入れない。**招待**を出し、ホストが招待のメールのリンクから NIHO にログインして結び付ける（「招待リンク」）。入力に `"invite": true` を足すと、`register` の最後に招待も作る。`invite` の入力は `{ "email": "…" }`（登録済みのホストアカウントのアドレス）だけ。出力は ID・結果の種類だけで、**リンクは出さない**（メール job が送る。ops は持たない）。`invite` の `plan`（`--yes` なし）は、ホストアカウントの状態・NIHO アカウントの結び付き・開いている招待の有無を読むだけ。

```json
{
  "email": "…",
  "providerId": "…",
  "seller": { "providerDisplayName": "…", "sellerDisplayName": "…", "stripeConnectAccountRef": "acct_…" }
}
```

- `EXPERIENCE_DATABASE_URL`（任意で `EXPERIENCE_DATABASE_ROLE`）。値は表示しない。出力は ID・口座の末尾 4 文字・結果の種類だけ（アドレスや名前は出さない）。
- `seller` なし：提供者は先に存在している必要がある。アカウントが無ければ作り（同じアドレスなら同じアカウント）、`grantProviderOwner` で OWNER にする。既存の権限は変えない。
- `seller` あり（3 段目）：先にホストアカウント用の販売者を登録する（`SiteSaleRegistration.provisionHostAccountSeller`。提供者が無ければ作る。NIHO の ID は受け取らない。`sel_` の参照をここで作る）。**migration の identity で実行する**（runtime の role は販売者 profile を書けない）。新しく登録するときは `EXPERIENCE_STRIPE_PLATFORM_SECRET_KEY` で口座を Stripe に照会し、`ready` でなければ何も書かない。同じ内容なら何もしない。違う内容の profile、NIHO 用の profile、他の販売者が使っている口座は拒む（変えるのは別の確認済みの手順）。手数料の設定・商品・利用同意は作らない（手数料とサポートの同意は OWNER が設定 › NIHOサポートで、利用同意は設定 › 受取口座で行う）。

### NIHO 方式の販売者を移す

NIHO ログインの時期に登録した販売者（NIHO の key を持つもの）は、同じ提供者・同じ口座・同じ名前のまま、ホストアカウントの方式へ移す。`seller` を次の形にする。

```json
{ "email": "…", "providerId": "…", "seller": { "convertFromNiho": true, "stripeConnectAccountRef": "acct_…" } }
```

- 口座は、いま登録されているものと一致していなければ止まる（別の口座への変更は、審査した販売者変更の手順で行う）。
- NIHO の key を外し、`sel_` の参照を新しく作る。提供者の商品（下書き）は新しい参照に移り、`version` が上がる。
- 公開済みの版は書き換えられない（DB の trigger で固定）。そのため、NIHO の時期に公開した版の上に掲載（公開中・停止中）が立っている提供者は、移さずに止める（移すと公開の販売者ページとホスト紹介が販売者を見つけられなくなるため）。
- Stripe への照会はしない（口座は変わらず、公開のたびに照会する）。Stripe のキーは要らない。migration の identity で実行する。
- NIHO の OWNER の権限はそのまま残る。`email` のホストアカウントを、移行と同じトランザクションで OWNER にする。OWNER にできないとき（停止中、この提供者の別の権限、すでに有効な OWNER が 30 件の提供者（`HOST_PROVIDER_OWNER_LIMIT`）、別のホストアカウントの OWNER がいる）は、何も移さない。口座の利用同意は、その OWNER が改めて記録する。

### 最初の販売者（コミュニティディナー）

1. Stripe のダッシュボードで、既存の接続済み口座（NIHO で接続したもの）の ID・国（JP）・通貨（JPY）・決済と入金が有効なことを確かめる。販売者名（特商法の販売者名。Stripe の口座の表示名ではない）と事業者を確かめる。
2. 入力ファイルを作る：OWNER のメールアドレス、提供者 ID（無ければ新しく決める）、`seller`（提供者名・販売者名・口座 ID）。
3. `plan` で内容を確かめ、`register --yes`（migration の identity と Stripe のキー）。出力の host account ID を記録する。監査は DB の行（profile・membership・同意の履歴）と実行記録に残す。
4. OWNER がメールのリンクでログインし、設定 › 売り方の「前の契約の条件」で手数料の条件に同意し（前の契約の体験があるときだけ出る。#940）、設定 › 受取口座で Stripe の状態が「売上を受け取る準備ができています」であることを見て、同意文を読んで同意する（印が「準備済み」になる）。
5. 販売者表示（`/host/seller`）とホスト紹介を入れ、体験を作り、写真・料金・取消条件・開催枠を入れて「同意して公開」。

## staging で開く

1. migration `0064`・`0065` と runtime の権限（`scripts/gcp/experience-db-grants.mjs`）を適用する。
2. `STG_GUEST_MAIL_ENABLED=true`（メール job）を確かめ、上の NIHO トークンのフラグを `false` か未設定にする（`STG_PROVIDER_OPERATIONS_API_ENABLED`・`STG_PROVIDER_PAGES_API_ENABLED`・`STG_HOST_ARTICLE_LINKS_ENABLED`）。
3. `STG_PAYOUT_ACCOUNT_CONSENT_VERSION`（合成の版でよい）と `STG_STRIPE_PLATFORM_SECRET_KEY_REF`（予約と同じ `STRIPE_CONNECT_PLATFORM_SECRET_KEY:<version>`）を入れる。
4. 合成の提供者に、合成のアドレスでホストアカウントを、テストモードの接続済み口座で販売者を登録する（上の script、`seller` 付き）。
5. `STG_HOST_ACCOUNTS_ENABLED=true` で候補を作り、候補 URL でログイン・ログアウト・期限切れ・別ブラウザ・push を確かめる。公開も試すなら `STG_PUBLICATIONS_ENABLED`・`STG_HOST_PUBLICATION_API_ENABLED` も ON にし、受取口座の表示・30 分を過ぎた同意（ログインし直して戻る）・同意・取り消し（公開中が止まる）・公開・停止・再開・販売者表示・ホスト紹介を確かめてから昇格する。止めるときは variable を `false` に戻して新しい候補を作る。

## 注意

- iOS のホーム画面アプリは Safari と cookie を共有しない（追加した時点の複製だけ）。NIHO アカウントでのログイン（上）は、NIHO の往復がアプリの中で完結するかを実機で確かめる（stg の受入。2026-11-14 時点では未確認）。メールのリンクは Safari で開くので、アプリの中でリクエストしたリンクはアプリで使えない。今は Safari でログインしてから追加する。期限が切れたら追加し直す。アプリの中で完結させるには、コードを入力する方法などを別に足す必要がある。
- メールのアプリが自分のブラウザでリンクを開くと、別のブラウザ扱いで使えない。メールに「リンクをコピーしてリクエストしたブラウザに貼り付けてください」と書いている。
