# 本番候補の配備と公開ゲート

> 販売プランの切替は [#507](https://github.com/niho-life/niho-experience/issues/507) と [販売プランの新仕様](experience-sales-plans.md) を参照。以下のおまかせ20%・代理受領15%・体験後3日の送金は切替前の運用です。新規開放では、新しいサポート15%の販売法人・Stripe設定・顧客対応・月次払いと、独立10%のDirect Chargeをstgで確認してから [#712](https://github.com/niho-life/niho-experience/issues/712) に進みます。

対象: [#5](https://github.com/niho-life/niho-experience/issues/5)、[#15](https://github.com/niho-life/niho-experience/issues/15)、[#92](https://github.com/niho-life/niho-experience/issues/92)、[#84](https://github.com/niho-life/niho-experience/issues/84)（機能のフラグ）。2026-11-08 更新。**販売開始、検索公開、外部提供者登録、ホストのカレンダーは別々に受入する。**

## 固定する構成

| 項目 | 設定 |
| --- | --- |
| GCP | 初期pilotは既存 `niho-app-prd` を共用し、Cloud Runサービス・実行ID・配備権限を分離。`asia-northeast1` |
| Cloud Run | `niho-experience`、`experience-runtime`（権限なし）、1 vCPU / 512 MiB、候補段階は min 0 / max 2 |
| イメージ | 本リポのレビュー済み `main` の40文字SHA。資格情報なしで build と smoke を行い、SHA256確認済みのイメージだけを配備jobへ渡す |
| 配備権限 | `experience-deployer` に `niho-experience` サービス単位の `roles/run.admin`、専用Artifact Registryのwriter、runtime SAだけのService Account Userを付与。専用 Workload Identity Pool は GitHub repository ID `1425500695`、`refs/heads/main`、`production` environment、手動起動、`deploy-production.yml` の同時一致を要求 |
| GitHub | `production` environment は `main` のみ。owner決定（2026-11-03）によりrequired reviewerは不要。起動者IDと再実行者をworkflowで検査し、WIFも本人IDへ限定。`PRODUCTION_DEPLOY_ENABLED=true` は設定が揃うまで付けない |
| 初期revision | `EXPERIENCE_API_MODE=http`、`EXPERIENCE_PUBLIC_API_VERSION=1.0`、`EXPERIENCE_GUIDE_PUBLIC_SOURCE=static`、`SITE_URL=https://travel.niho.life`、`NEXT_PUBLIC_NIHO_WEB_ORIGIN=https://niho.life`、`SITE_INDEXING=allow`（オーナー決定 2026-11-07。それまでは `block`）、`BOOKINGS_ENABLED=false`、`HOST_CONSOLE_ENABLED=false`。`MOCK_CATALOG` と `UMAMI_WEBSITE_ID` は渡さない |

### Mapboxの公開トークン

体験の地図は `NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN` をNext.jsのビルド時にブラウザー用JavaScriptへ埋め込む。Cloud Runのruntime環境変数やSecret Managerに登録するだけでは反映されない。`niho-app` と共有するURL制限済みの公開 `pk.` トークンを、このリポジトリの `MAPBOX_PUBLIC_TOKEN` GitHub repository variable に設定し、本番・stagingのDocker buildで `NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN` build argとして渡す。許可URLには `https://travel.niho.life/*`、`https://travel-candidate.niho.life/*`、`https://travel-stg.niho.life/*` を含める。公開トークンの値はGit、Issue、PR、workflow出力へ書かない。Previewは許可URL外のためトークンを渡さない。

初期pilotでは既存の `niho-app-prd` にCloud Runサービスと限定した配備IDを足し、既存のglobal external Application Load BalancerとCloudflare proxyを再利用する。新規プロジェクト作成と新しいロードバランサーは不要。GCP project Owner、請求、API有効化、クォータの管理境界は共有する一方、GitHub deployerのCloud Run Adminは `niho-experience` サービスだけに付け、既存アプリのサービス・runtime identity・DB/Secretsへ権限を与えない（[Cloud Runのリソース単位IAM](https://docs.cloud.google.com/run/docs/securing/managing-access)）。売上や取り扱いデータが増える、組織ポリシー・障害範囲・請求分離が必要になる段階では専用GCP projectへ移行する。Googleは Cloud Run domain mapping をproductionに推奨していないため、DNS onlyのdomain mappingは採らない。Cloud RunはALB経由だけを受けるingressとし、候補も読み取り専用の専用edge経路で確認する。プレビュー用deployerに本番権限は付けない。

## 初回準備（本番設定の確認後）

### 独立認証の本番有効化（#456、2026-11-07）

ホストと Admin の本人確認・口座の正本は [ADR 0003](adr/0003-experience-independence.md) に従う。以下の手順では NIHO Host v1 の配備・NIHO の口座再利用同意を前提にしない。この節を、後述の旧 NIHO 認証を使う有効化手順より優先する。

1. レビュー済みの main SHA を固定し、公式の `apply-experience-db-migrations.mjs` で `0064`〜`0066` と runtime grants を適用する。既存予約・販売者・公開版の件数を事前に確認する。実レコードとアドレスは公開の証跡へ書かない。
2. Stripe は既存 NIHO プラットフォームを使い、Experience 専用の制限付きキーを Secret Manager に登録する。NIHOapp の全権限キーを Experience runtime に渡さない。現行コードに必要な権限は、接続口座の Checkout Sessions・Charges and Refunds の書込み、Payment Intents・Balance・Balance Transaction Sources・Payouts の読取り、Accounts・Application Fees の読取り、Login Links・Transfers の書込み。新規口座の作成は `EXPERIENCE_HOST_CONNECT_ONBOARDING_ENABLED`（下の「ホストの受取口座（3a）の前提」）を ON にするまで開かないので、それまで Accounts・Account Links の書込みは不要。
3. 予約を開く場合は、Experience 専用の Connect webhook と署名鍵、checkout IP HMAC 鍵も用意する。webhook のイベントは [staging の予約設定](host-calendar-staging.md#旅行者の予約stripe-テストモード285) と同じ。既存 NIHOapp の webhook と署名鍵は変更しない。
4. SMTP の host・port は NIHOapp の既存 `RECEIPT_DELIVERY_SMTP_HOST`・`RECEIPT_DELIVERY_SMTP_PORT` を再利用する。Experience の送信user/passwordは承認済みWorkspace送信アカウントと既存app-password Secret `GMAIL_APP_PASSWORD` を使い、From `info@niho.life` のverified send-asとして送る。共有 `RECEIPT_DELIVERY_SMTP_USER` / `RECEIPT_DELIVERY_SMTP_PASSWORD` は変更しない（NIHO 側の送信経路へ波及させない）。user名はExperience専用Secret `experience-prd-smtp-user` に保存し、[本番メール設定スクリプト](../scripts/gcp/setup-production-mail.sh)でruntime `experience-runtime@niho-app-prd.iam.gserviceaccount.com` に `experience-prd-smtp-user` と `GMAIL_APP_PASSWORD` のSecret単位accessorだけを付ける。スクリプトはpassword値を読み出さず、送信userは実行時の環境変数から受け取る。出力される数値versionを `PROD_SMTP_USER_REF`・`PROD_SMTP_PASSWORD_REF` に設定し、host・portは既存versionを固定する。送信者は現行値 `PROD_MAIL_FROM=NIHO <info@niho.life>`、Reply-Toは `PROD_MAIL_REPLY_TO=info@niho.life` を保持する。2026-11-18の旧SMTP実メールはSPF自体はpassしたがFromドメインとalignmentせず、Google DKIM `d=1e100.net` もalignmentせず、DMARCがfailした。切替後の実ヘッダーでDKIM `d=niho.life` とDMARC passを再確認する。Workspace DKIMは有効でDNS TXTも一致していたため、この切替でSPF/DKIM/DMARCのDNSを変更しない。
5. Google OAuth の本番 callback と、既存管理者本人のアドレスを照合して `PROD_ADMIN_ALLOWED_EMAILS` を設定する。`PROD_PROVIDER_PAGES_API_ENABLED` など、ホストの NIHO トークンを使う競合 flag を外す。`PROD_GUEST_MAIL_ENABLED`・`PROD_HOST_ACCOUNTS_ENABLED`・`PROD_ADMIN_SUPPORT_CONSOLE_ENABLED`・`PROD_ADMIN_GOOGLE_LOGIN_ENABLED` と、承認済み `PROD_PAYOUT_ACCOUNT_CONSENT_VERSION=experience-payout-account-2026-11-07-v1` を設定する。
6. 最初の OWNER と販売者は [ホストアカウントの登録手順](host-accounts.md#登録ops) で登録する。事業者・既存接続口座・OWNER を照合し、同意や公開を運用 SQL で代行しない。実アドレス・口座 ID をリポ・GitHub の本文へ置かない。
7. staging の合成体験で予約・Stripe テスト決済・確定 webhook・取消／返金まで確認する。`run.app` の直アクセスには Cloudflare の `CF-Connecting-IP` が無いため、ブラウザからの checkout は安全のため 503 になる。予約を開く受入には、このヘッダーを上書きする信頼できる edge 経路と、origin への直アクセスの制限が必要。欠けたヘッダーを任意のクライアント値へ fallback させない。
8. 公式 workflow の `candidate` → 候補確認 → 同じ SHA・revision・digest の `promote`。メールログイン、許可済み Admin、公開データ、予約停止、既存 Guide を確認する。予約・公開の gate はそれぞれの受入後に開く。Secret の登録だけ、DB 移行だけ、または候補の作成だけを、本番有効化済みと扱わない。

1. `@niho.life` の `niho-app-prd` Ownerで `ORG_ID=299180592876 PROJECT_ID=niho-app-prd ALLOW_SHARED_NIHO_APP_PROJECT=true bash scripts/gcp/setup-production.sh` を実行する。既存請求先は確認するだけで変更しない。スクリプトは専用Artifact Registry、runtime/deployer SA、GitHub OIDC pool/providerを作り、認証必須のprivate bootstrap serviceを用意する。公開host ruleは候補revisionの昇格まで追加しない。deployerの `roles/run.admin` はこのCloud Run serviceにだけ付与する。出力されたGitHub variablesを記録する。
2. GitHubの `production` environment が **mainのみのbranch rule** を持ち、prod WIFの `actor_id` が `252574334`（niho3 / ghN）、`345803507`（taku-niho / ghL）、`119937906`（takuyatakahama3）の3件だけであることを確認する。本人起動・再実行ガードをmainへ反映してからrequired reviewersを外す。元のEnvironment/provider設定を保存し、rollback時はreviewersを先に戻す。スクリプトが出した `PROD_GCP_*` 6変数をrepository variablesに登録する。preview用 `GCP_*` と混ぜない。最後に `PRODUCTION_DEPLOY_ENABLED=true` を登録する。
3. `.github/workflows/deploy-production.yml` を `main` から `action=candidate` で手動起動し、入力 `commit_sha` を起動時の `main` SHA と完全一致させる。ホストカレンダーの受入前は `enable_host_calendar=false` を選ぶ。workflow は資格情報なしで build/smoke → 保護環境で image push → digest固定の `--no-traffic --tag candidate-<sha12>` → NIHO本番公開APIの一覧・revision専用URL・runtime env・robots・preview 404 を確認する。APIが未配備で404なら候補を受け入れない。実行結果に出るSHA・revision・**Cloud Run実行用image digest**・候補URLを確認する。DockerがOCI indexをpushした場合、Cloud Runの実行用digestはその `linux/amd64` 子manifestとなる。workflowは親子関係を検証し、両方のdigestを記録する。
4. 候補URLを確認して受け入れた後、別の手動実行で `action=promote` を選び、候補実行の同じ `commit_sha`、`candidate_revision`、**実行用digest** を `candidate_image_digest` に、同じ `enable_host_calendar` を入力する。保護環境で既存revisionのcommit label・不変image digest・停止設定・候補URLを再検証し、そのrevision自体を昇格する。promotionではbuild・image push・再配備を行わない。候補SHA・revision・digest・配備run・環境変数・HTTP結果を #15 に記録する。予約停止は維持する。検索はオーナー決定（2026-11-07）で公開し、候補と昇格の前に robots.txt・sitemap・トップの `robots` を確かめる。

### Experience DB migration の本番手順

- `enable_host_calendar=true` のcandidateとpromotionは、対象SHAの `packages/experience-store/migrations/*.sql` 一覧をCloud Run candidateの内部照合routeへ送り、`experience_schema_migrations.name` の全件と照合する。照合できない、DBへ接続できない、未適用・想定外migrationがある場合はworkflowが失敗し、promotionへ進まない。候補は0% trafficのままなので、照合失敗時は候補を昇格せず、先にmigrationを適用してから同じSHAで候補を作り直す。
- 適用はレビュー済みのmain SHAにある `scripts/gcp/apply-experience-db-migrations.mjs` だけを使う。対象DBが `experience_prd` であること、current ledgerと対象SHAの差分、各migrationの個別手順を先に確認する。runtime接続が0件でない場合、このscriptは適用前に停止する。停止した場合は強制切断やguardの緩和をせず、接続が0になる運用時間帯へ移す。
- 本番のホスト画面が開いていると `/host/api/team/access` などのpollingが接続を再作成する。作業時間帯はホストの操作・background pollerを止め、既存requestの完了とPoolのidle接続解放（`idleTimeoutMillis=30s`）を待つ。管理用のread-only確認でもruntime接続を作らないよう、migration用の管理経路から実行する。`pg_terminate_backend` は使わない。
- Experienceリポジトリのrootから、対象環境を固定する `CONFIRM_EXPERIENCE_DB_MIGRATE=niho-app-prd niho-db.sh prd --via-bastion -- node scripts/gcp/apply-experience-db-migrations.mjs` 経路で適用し、scriptの終了結果で適用件数・ledger・runtime grantsの照合が成功したことを確認する。その後、新しいproduction candidateのmigration照合とsmokeを完了し、同一SHA・revision・digestでpromotionする。scriptがruntime接続を検出して停止した場合はDBを変更していないので、接続0を確認してから再開する。

`--set-env-vars` に渡す初期8項目、`HOST_CONSOLE_ENABLED`、下の「[機能のフラグ](#機能のフラグ84)」が本サービスの runtime 設定全量である。`enable_host_calendar=false` はカレンダー用 Secret と Cloud SQL 接続を除去し、`/host/calendar` の404を確認する。`true` は次の受入条件を満たした場合だけ選ぶ。固定の管理入口は候補作成・昇格前とプレビューでrevision設定とHTMLから確認する。管理リンクの認証・登録・口座状態はNIHOが判定し、セルフ登録の公開設定とは区別する。運用で値を足す際は workflow（機能のフラグなら `scripts/deploy/runtime-flags.mjs` の表）を同時に更新し、Cloud Run画面での一時変更を正本としない。`UMAMI_WEBSITE_ID` はポリシーの追記後、別PRで本番だけに追加する。

### ホストカレンダーの本番候補を有効にする条件（#92）

1. NIHO app-connect Web・ホストAPI（niho-app #19282、#19283）を先にマージしてstgへ配備し、`APP_CONNECT_WEB_ORIGINS` に対象サイトのexact originを登録する。NIHOアカウントでのログイン、提供者権限、再認証、ログアウトをstgで確認する。本番NIHOへの反映はその後に行う。
2. 体験専用PostgreSQL DB `experience_prd` を `gcloud sql databases create` で作り、`CONFIRM_EXPERIENCE_DB_MIGRATE=niho-app-prd` を付けて `niho-app` の `niho-db.sh prd --via-bastion -- node scripts/gcp/apply-experience-db-migrations.mjs` を実行する。空のDBではscriptが先にruntime接続URLをSecret `experience-prd-database-url` の新versionへ保管し、NOLOGINの `experience_prd_migrator` と限定LOGINの `experience_prd_runtime` を作って、`packages/experience-store/migrations/` の全SQLファイルを辞書順（両方の `0010` を含む。`0006` は停止・旧revision drain・snapshot後に適用。詳細は [体験業務の移行手順](experience-runtime.md)）に移行専用IDで適用し、runtimeの権限を宣言どおりに付ける（手順の詳細は [stg手順](host-calendar-staging.md#以降のmigrationとruntime権限)）。出力された `RUNTIME_DATABASE_URL_REF` が `PROD_EXPERIENCE_DATABASE_URL_REF` の値になる。Cloud Run実行IDには `roles/cloudsql.client` を[対象instanceに限るIAM条件](https://docs.cloud.google.com/sql/docs/postgres/iam-conditions)付きで付け、DBユーザーにも体験専用DBの権限だけを与える。既存のprivate IPのみ・connector必須のinstanceへ接続するため、候補はCloud SQL接続と `default` VPC/subnetへのDirect VPC egress（private rangesのみ）を併用し、双方を検査する。`0009`/`0010` の private bucket、uniform access、public access prevention、runtime IAM と `GUIDE_MEDIA_BUCKET` は [Guide CMS](guide-cms.md) に従い、editor flag とGuide public sourceは受入までOFF/staticを維持する。`provider_memberships` は権限を確認した非公開の移行処理で投入し、公開リポ・CI・ログに実IDを記録しない。
3. Google OAuth Web clientに `https://travel.niho.life/host/calendar/google/callback` を許可し、同意画面の状態を確認する。ExperienceのCalendar接続が要求するscopeは `calendar.calendarlist.readonly`、`calendar.events.freebusy`、`calendar.app.created`。下表のSecret Manager secretへ値を保存し、Cloud Run実行IDへ対象SecretのAccessorだけを付与する。値と接続URLはGitHub変数やPRに書かない。`EXPERIENCE_DATABASE_URL` はその専用DBを指し、Cloud SQL接続に対応させる。
4. stgで本人のGoogle接続・読み取り元予定のbusy表示・繰り返し枠の競合・切断/失効・他提供者からのアクセス拒否を確認する。**現行NIHO予約枠にはGoogle busyはまだ反映されない**ので、既存販売枠はNIHO側で閉じる。候補の無認証HTTP検査は画面の存在と設定を確認するだけで、この本人操作の代わりにはならない。
5. stg受入証跡を #92 に記録してから、GitHub repository variablesに下表のSecret参照と `PROD_EXPERIENCE_CLOUDSQL_INSTANCE`（`project:region:instance`）を設定し、最後に `PROD_HOST_CALENDAR_READY=true` を入れる。候補と昇格の双方で `enable_host_calendar=true` を選ぶ。workflowはSecret参照の数値version固定、Cloud SQL instanceのproject一致、6設定の参照、`/host` のログイン導線、`/host/calendar` の存在を検査する。候補のOAuth redirectは `SITE_URL` の本番hostを指すため、tagged revisionのURLで実際のGoogle接続を完了できない。昇格直後に本番hostで本人がログイン・Google接続・busy反映を確認し、失敗したら直前revisionへ戻す。

| GitHub repository variable（Secret名と数値versionだけ） | Secret Manager secret名 | Cloud Run環境変数 |
| --- | --- | --- |
| `PROD_HOST_SESSION_SECRET_REF` | `experience-prd-host-session` | `HOST_SESSION_SECRET` |
| `PROD_NIHO_FIREBASE_WEB_API_KEY_REF` | `experience-prd-niho-firebase-web-api-key` | `NIHO_FIREBASE_WEB_API_KEY` |
| `PROD_EXPERIENCE_DATABASE_URL_REF` | `experience-prd-database-url` | `EXPERIENCE_DATABASE_URL` |
| `PROD_EXPERIENCE_GOOGLE_CLIENT_ID_REF` | `experience-prd-google-client-id` | `EXPERIENCE_GOOGLE_CLIENT_ID` |
| `PROD_EXPERIENCE_GOOGLE_CLIENT_SECRET_REF` | `experience-prd-google-client-secret` | `EXPERIENCE_GOOGLE_CLIENT_SECRET` |
| `PROD_EXPERIENCE_GOOGLE_TOKEN_KEY_REF` | `experience-prd-google-token-key` | `EXPERIENCE_GOOGLE_TOKEN_KEY` |

Cloud Run側はSecretの数値versionを固定する。鍵を更新するときはSecretに新versionを作り、参照変数を更新して新しい候補revisionを作る。`PROD_HOST_CALENDAR_READY` をfalseに戻しても既存revisionの公開状態は変わらない。緊急停止は前の `enable_host_calendar=false` revisionへtrafficを戻し、NIHO側の旧枠も別途止める。

### Experience guest mail feedback callback（#375 / NIHO #19312）

- 本番callbackはGitHub repository variables `PROD_EXPERIENCE_MAIL_FEEDBACK_AUDIENCE` と `PROD_EXPERIENCE_MAIL_FEEDBACK_SERVICE_ACCOUNT_EMAIL` の両方があるときだけ有効。片側だけなら、認証情報を得る前の検査でcandidate/promoteを止める。
- 許可値はaudience `https://travel.niho.life`、NIHO API runtime identity `nihoapp-runner@niho-app-prd.iam.gserviceaccount.com`。配備後は Cloud Run revision を読み戻して両方を確認する。
- callback設定時は `PROD_GUEST_MAIL_ENABLED=true` を必須とする。workflowはcandidateへ両値を載せ、候補readbackとpromote時の再readbackで現在の設定との一致を確認する。設定後にrepository variableが変わった場合はpromoteを拒否する。
- NIHO側は `EXPERIENCE_GUEST_MAIL_FEEDBACK_URL=https://travel.niho.life/internal/experience-mail-feedback/v1/events` と `EXPERIENCE_GUEST_MAIL_FEEDBACK_AUDIENCE=https://travel.niho.life` を同時に設定する。片側だけでは起動時validationで止まる。双方未設定時はcallbackが404で閉じる。

### 機能のフラグ（#84）

予約なし通訳の提供者ごとの設定には migration `0107_provider_standalone_translation_settings.sql` と runtime grant が要る。公式のmigration runnerでアプリコードより先に適用し、既存提供者は行がない状態をオフとして扱う。`TRANSLATE_STANDALONE_API_ENABLED` は別の環境flagであり、これを開く前に通常のstg・本番受入を行う。

メッセージの「対応済みにする」（#786）を含むコードの配備前に、公式の migration runner で `0108_guest_question_resolution_boundary.sql` を適用する。ホストの一覧と会話の取得がこの列を読む。

承認制の支払い期限（承認から24時間、#888）を含むコードの配備前に、公式の migration runner で `0111_approval_payment_window.sql` を適用する。承認の処理が仮押さえの期限を延ばすのに、`bookings` の不変トリガー `protect_booking_snapshots` の例外が要る。**先に適用して構わない**：今の版は例外の設定（`experience.hold_extension`）を持たないので、動きは何も変わらない（`bookings` へのほかの書き込みは今までどおり。期限を動かす書き込みは今までどおり拒まれる）。**適用前に新しいコードを配備しない**（承認がトリガーに拒まれ、事務局の承認が 500 になる）。コードだけを前の版へ戻しても壊れない：延ばした期限の予約は、列も形も同じで期限が後ろにあるだけなので、前の版がそのまま読み、期限が来れば今までどおり解放と期限切れのメールが動く。migration を戻す必要はない。権限（`experience-db-grants`）・flag・Secret は変えない。

開催の無い日の需要（#965、[host-analytics.md](host-analytics.md)）を含むコードの配備前に、公式の migration runner で `0118_traveler_metric_date_search.sql` を適用する。計測の2つの表（`traveler_metric_events`・`traveler_metric_daily`）の、できごとの名前の CHECK に `date_search`（一覧で日付を絞り込んだ）を足すだけ。列・行・runtime の権限は変えない（grants の reconcile は要らない）。**先に適用して構わない**：今の版は `date_search` を送らない。**適用前に新しいコードを配備しない**：フラグ `TRAVELER_METRICS_ENABLED` が ON のとき、一覧で日付を選んだ送信の書き込みが CHECK で断られ、同じ送信に入ったほかのできごと（閲覧など）も数えられない（受け口は 503。旅行者の画面は何も変わらない）。コードだけを前の版へ戻しても壊れない（前の版は `date_search` を送らず、読まない）。migration を戻す必要はない。

本人がホストのアカウントを消す処理（#942 の3本目、[host-closure.md](host-closure.md)、ADR 0004 §12）を含むコードの配備前に、公式の migration runner で `0117_host_account_deletion.sql` とその runtime grants を適用する。足すのは、`host_accounts.deleted_at` とその CHECK（消したアカウントは `SUSPENDED` でメールアドレスを持たない）、追記だけの表 `host_account_deletions`、消した印を外させないトリガーと、消したアカウントに結び付け・メンバーを付けさせないトリガー、監査の記録の via に `ACCOUNT_DELETION` を足すことだけ。既存の行は変えない（列は空で始まる）。runtime の権限は `experience-db-grants.mjs` の宣言どおり（`host_account_deletions` は INSERT だけ。本人のプロフィールを消すため、`experience_provider_member_profiles` と `experience_provider_member_profile_publications` に DELETE を足す）。**先に適用して構わない**：今の版は新しい列と表を読まず、消したアカウントはまだ無いので、足したトリガーは何も断らない（active なメンバーの行と結び付けを書くたびに、アカウントの行を FOR SHARE の行ロックで読む。消している最中の書き込みに確定を待たせるため）。**適用前に新しいコードを配備しない**：アカウントを消す処理が列と表を書けず、500 になる（ほかの画面は動く）。コードだけを前の版へ戻しても壊れない：消したアカウントは前の版でも停止中でメールアドレスが無く、結び付けも外れているので、ログインできない（前の版の事務局の「停止を解除」は、データベースの CHECK が断る）。migration を戻す必要はない。flag・Secret は変えない（アカウントを消す操作は、ホストアカウントと DB があるときのアカウント画面に出る）。

ホストを閉じる処理（#942 の2本目、[host-closure.md](host-closure.md)）を含むコードの配備前に、公式の migration runner で `0116_provider_closure.sql` とその runtime grants を適用する。足すのは、`experience_providers` の閉じた印の2列（`closed_at`・`closed_by_actor_id`）、`provider_memberships` の外れた印の2列（`ended_at`・`ended_reason`）、追記だけの表2つ（`experience_provider_closures`・`provider_seller_disclosure_snapshots`）と、トリガーだけ。既存の行は変えない（列はどれも空で始まる）。runtime の権限は `experience-db-grants.mjs` の宣言どおり（`experience_providers` の UPDATE できる列に2列を足す。新しい表2つは INSERT だけ）。**先に適用して構わない**：今の版は新しい列と表を知らず、閉じたホストはまだ無いので、足したトリガーは何も断らない。メンバーの行を外す・入り直す書き込みは、トリガーが外れた印を埋める・空に戻すだけで、今までどおり通る。**適用前に新しいコードを配備しない**：公開側の読み取りが `closed_at` を読むので、体験のページが読めなくなる。コードだけを前の版へ戻しても壊れない：閉じたホストは、前の版でもページと受付が止まったままで、メンバーがいないので画面にも出ない（前の版では事務局の運営停止の操作が閉じたホストにも通るが、止めたページを再開する書き込みとメンバーを戻す書き込みはトリガーが断るので、開き直されない）。migration を戻す必要はない。flag・Secret は変えない（閉じる操作は、ホストアカウントと DB があるときのアカウント画面に出る）。

分析の数え始め（#945、[host-analytics.md](host-analytics.md)）を含むコードの配備前に、公式の migration runner で `0115_traveler_metrics.sql` を適用する。新しい表を3つ足すだけ（`traveler_metric_events`・`traveler_metric_daily`・`traveler_share_links`）で、既存の表は変えない。runtime の権限は `experience-db-grants.mjs` の宣言どおり（生のできごと：INSERT・DELETE、日ごとの数：INSERT・UPDATE・DELETE、共有リンク：SELECT だけ）。**適用前に新しいコードを配備しない**：メールの job の集計の1段が表を読めず、その段だけ毎分失敗する（ほかの段は動く）。フラグ `TRAVELER_METRICS_ENABLED` は既定 OFF で、OFF の間は旅行者の画面は何も送らない。ON にした日から数え始める。コードだけを前の版へ戻しても、表が残るだけで壊れない（前の版は表を読まない。残った生の行は、戻す前に集計されなかった分が最長2日を越えて残るので、戻すときは `DELETE FROM traveler_metric_events` を運用の手順で行う）。

日本語と英語の記事の対（#928）を含むコードの配備前に、公式の migration runner で `0112_guide_article_pairs.sql` を適用する。記事の一覧・取得が、足した列（NULL 可・既定なし）を読む。**先に適用して構わない**：今の版は新しい列を知らないので、動きは何も変わらない（記事の `INSERT`・`UPDATE`・`SELECT` は今までどおり。`content` に新しいキーは書かないので、前の版の `parseGuideContent` は結んだ記事も読める）。**適用前に新しいコードを配備しない**（記事の取得が列を選ぶので、一覧が読めなくなる）。コードだけを前の版へ戻しても壊れない：結んだ記事は、前の版では普通の記事として読め、編集・公開・停止できる（結んだ記事の言語を変える保存だけは、データベースが断る）。権限（`experience-db-grants`）・flag・Secret は変えない。

mock で出している機能を http mode で開くフラグを、repository variable `PROD_*` で候補 revision に渡す。どれも**未設定か `false` なら OFF**（そのフラグの環境変数・設定・Secret の参照を revision に載せない）で、今の候補は変わらない。

- **表は 1 つ**：`scripts/deploy/runtime-flags.mjs` の `FLAGS`。stg（`STG_*`）と本番（`PROD_*`）の workflow が同じ表を使う。
- **配備の前に検査**：候補・昇格の両方で、資格情報を得る前にこの script が variable を読み、次を確かめる。足りなければ variable の名前（値は出さない）を `::error` に出して止まる。
  - フラグの値が `true`・`false`・未設定のどれか
  - 下の「前提」のフラグが ON か。ホストの画面と DB は `enable_host_calendar=true` のときだけ配線されるので、`false` の候補ではどのフラグも ON にできない
  - 要る設定の形と、Secret の参照が `secret-name:数字version` か
  - 前提は `apps/web/src/lib/resolve-config.ts` の規則と同じ。加えて、予約にはメールを要る（確認メールと予約ページのため）。`apps/web/src/lib/deploy-runtime-flags.test.ts` が、表の各フラグの出力を `resolveConfig` に通して、起動が失敗せずフラグが ON になることを確かめる
- **host consoleの基礎設定**：`enable_host_calendar=true` なら `PROD_NIHO_EXPERIENCE_HOST_COMMON_CONTRACT_AUDIENCE=https://api.niho.life` を常に設定する。NIHO本人確認のservice ID token向けaudienceであり、Experience公開API flagとは独立する。Host v1 APIが未配備・未受入なら `HOST_PUBLICATION_API_ENABLED` はOFFのまま。
- **配備後の検証**：候補の revision の環境変数と Secret の参照のうち、表が扱う名前が、script の期待と完全に一致することを確かめる（余分なフラグも欠けも失敗）。昇格のときも variable を読み直して同じ検査をするので、候補を作ったあとで variable を変えると昇格は止まる。
- **本番の `BOOKINGS_ENABLED` は `false` のまま**：予約のフラグを ON にしても checkout は `UNAVAILABLE` を返す。販売の開始は下の「個別ゲートと切戻し」の「予約・販売」で別に判断する。

| フラグ（Cloud Run） | variable（`PROD_` の後ろ） | 前提 | 設定（variable、`PROD_` の後ろ） | Secret の参照（`PROD_` の後ろ）→ 環境変数 | workflow が入れる値 |
| --- | --- | --- | --- | --- | --- |
| `ADMIN_SUPPORT_CONSOLE_ENABLED` | `ADMIN_SUPPORT_CONSOLE_ENABLED` | ホストの画面・DB（配備capability） | — | `ADMIN_SESSION_SECRET_REF` → `ADMIN_SESSION_SECRET`（専用の32文字以上の乱数、数値version固定） | `NIHO_EXPERIENCE_ADMIN_ORIGIN`＝サイトのURL |
| `EXPERIENCE_GUEST_BOOKING_ENABLED` | `GUEST_BOOKING_ENABLED` | ホストの画面・DB、メール | `BOOKING_CONSENT_VERSION`、`PRIVACY_POLICY_URL` と `LEGACY_DIRECT_PRODUCT_HASH`（任意。[Community Dinner の設定](niho-support-sales.md#設定と-flag)） | `STRIPE_PLATFORM_SECRET_KEY_REF` → `EXPERIENCE_STRIPE_PLATFORM_SECRET_KEY`、`STRIPE_WEBHOOK_SECRET_REF` → `EXPERIENCE_STRIPE_WEBHOOK_SECRET` | — |
| `EXPERIENCE_GUEST_BOOKING_CHANGE_ENABLED` | `GUEST_BOOKING_CHANGE_ENABLED` | ゲスト予約、ゲストメール（予約者の日時変更 #720。先に `0094`） | — | — | — |
| `EXPERIENCE_MANAGED_SALES_WEBHOOKS_ENABLED` | `MANAGED_SALES_WEBHOOKS_ENABLED` | ゲスト予約 | `MANAGED_PLATFORM_ACCOUNT_ID` | `STRIPE_PLATFORM_WEBHOOK_SECRET_REF` → `EXPERIENCE_STRIPE_PLATFORM_WEBHOOK_SECRET`（Connect用と別の数値version固定参照） | — |
| `EXPERIENCE_MANAGED_SALES_ENABLED` | `MANAGED_SALES_ENABLED` | 完全代行Webhook、掲載API、Admin、ゲストメール | `MANAGED_LEGAL_SELLER_NAME`、`MANAGED_COMMERCIAL_TRANSACTIONS_URL`、`MANAGED_SELLER_NIHO_ACCOUNT_REF`、`MANAGED_AGREEMENT_VERSION`、`OWNER_SALES_PLAN_AGREEMENT_VERSION`（任意） | — | — |
| `EXPERIENCE_GUEST_MAIL_ENABLED` | `GUEST_MAIL_ENABLED` | DB | `MAIL_FROM`、`MAIL_REPLY_TO` | `SMTP_HOST_REF`・`SMTP_PORT_REF`・`SMTP_USER_REF`・`SMTP_PASSWORD_REF` → `EXPERIENCE_SMTP_*`、`MANAGED_PROVIDER_MAIL_RECIPIENTS_REF` → `EXPERIENCE_MANAGED_PROVIDER_MAIL_RECIPIENTS`（任意） | `EXPERIENCE_JOBS_AUDIENCE`＝サイトの URL、`EXPERIENCE_JOBS_SERVICE_ACCOUNT_EMAIL`＝`experience-jobs@<project>` |
| `EXPERIENCE_PUBLICATIONS_ENABLED` | `PUBLICATIONS_ENABLED` | ホストの画面・DB | `PUBLICATION_CONSENT_VERSION`、`PUBLIC_MEDIA_BUCKET` | DB capability → `EXPERIENCE_DATABASE_URL` | — |
| `EXPERIENCE_HOST_PUBLICATION_API_ENABLED` | `HOST_PUBLICATION_API_ENABLED` | Experience publications | — | — | — |
| `EXPERIENCE_PROVIDER_PAGES_API_ENABLED` | `PROVIDER_PAGES_API_ENABLED` | legacy NIHO provider-pages consumer（有効化禁止） | — | — | — |
| `EXPERIENCE_PROVIDER_OPERATIONS_API_ENABLED` | `PROVIDER_OPERATIONS_API_ENABLED` | ホストの画面・DB | — | — | — |
| `EXPERIENCE_TRANSLATE_API_ENABLED` | `TRANSLATE_API_ENABLED` | ホストの画面・DB。Host AccountではNIHOサービス認証audience | — | — | — |
| `EXPERIENCE_TRANSLATE_STANDALONE_API_ENABLED` | `TRANSLATE_STANDALONE_API_ENABLED` | ホストの画面・DB・Experience Host Accounts、NIHO common-contract audience | — | — | — |
| `EXPERIENCE_GUEST_QUESTIONS_ENABLED` | `GUEST_QUESTIONS_ENABLED` | ホストの画面・DB、Provider APIとは併用不可 | — | — | — |
| `EXPERIENCE_PERSON_MESSAGES_ENABLED` | `PERSON_MESSAGES_ENABLED` | ホストの画面・DB・ゲストメール・日本語サイト、Provider APIとは併用不可 | — | — | — |
| `EXPERIENCE_PEOPLE_PAGES_ENABLED` | `PEOPLE_PAGES_ENABLED` | DB・日本語サイト | — | — | — |
| `EXPERIENCE_GROUP_INQUIRY_ENABLED` | `GROUP_INQUIRY_ENABLED` | DB・ゲストメール（相談の受付メール） | — | — | — |
| `EXPERIENCE_TRANSLATION_ENABLED` | `TRANSLATION_ENABLED` | メールか質問 | — | `ANTHROPIC_API_KEY_REF` → `EXPERIENCE_ANTHROPIC_API_KEY` | — |
| `EXPERIENCE_GUEST_REVIEWS_ENABLED` | `GUEST_REVIEWS_ENABLED` | DB | — | — | — |
| `EXPERIENCE_EMBED_ENABLED` | `EMBED_ENABLED` | ホストの画面（枠の中の予約は予約のフラグに従う） | — | — | — |
| `EXPERIENCE_TRAVELER_METRICS_ENABLED` | `TRAVELER_METRICS_ENABLED` | DB・`EXPERIENCE_GUEST_MAIL_ENABLED`（集計はメールの job の1段）・`EXPERIENCE_GUEST_BOOKING_ENABLED`（送り元の制限の鍵 `EXPERIENCE_CHECKOUT_IP_HMAC_KEY`）。migration 0115（一覧の日付の絞り込みを数える版からは 0118 も）を先に当てる（[host-analytics.md](host-analytics.md)） | — | — | — |
| `EXPERIENCE_HOST_ATTENDANCE_ENABLED` | `HOST_ATTENDANCE_ENABLED` | 予約 | — | — | — |
| `HOST_SALES_LEDGER_ENABLED` | `HOST_SALES_LEDGER_ENABLED` | ホストの画面・DB | — | — | — |
| `HOST_SALES_PAYOUTS_ENABLED` | `HOST_SALES_PAYOUTS_ENABLED` | 売上（台帳） | — | `STRIPE_PLATFORM_SECRET_KEY_REF` → `EXPERIENCE_STRIPE_PLATFORM_SECRET_KEY` | — |
| `HOST_NOTIFICATION_SETTINGS_ENABLED` | `HOST_NOTIFICATION_SETTINGS_ENABLED` | ホストの画面・DB | — | — | — |
| `EXPERIENCE_HOST_CALENDAR_FEED_ENABLED` | `HOST_CALENDAR_FEED_ENABLED` | ホストの画面・DB | — | `CALENDAR_FEED_KEY_REF` → `EXPERIENCE_CALENDAR_FEED_KEY` | — |
| `HOST_PWA_ENABLED` | `HOST_PWA_ENABLED` | ホストの画面 | — | — | — |
| `HOST_PUSH_ENABLED` | `HOST_PUSH_ENABLED` | PWA・DB | `HOST_PUSH_VAPID_PUBLIC_KEY`、`HOST_PUSH_VAPID_SUBJECT` | `HOST_PUSH_VAPID_PRIVATE_KEY_REF` → `HOST_PUSH_VAPID_PRIVATE_KEY` | `HOST_PUSH_JOB_AUDIENCE`＝サイトの URL、`HOST_PUSH_JOB_SERVICE_ACCOUNT_EMAIL`＝`experience-host-push@<project>` |
| `EXPERIENCE_GOOGLE_BUSY_SYNC_ENABLED` | `GOOGLE_BUSY_SYNC_ENABLED` | ホストの画面・DB | — | — | `EXPERIENCE_GOOGLE_JOBS_AUDIENCE`＝サイトの URL、`EXPERIENCE_GOOGLE_JOBS_SERVICE_ACCOUNT_EMAIL`＝`experience-google-jobs@<project>` |
| `EXPERIENCE_GOOGLE_BOOKING_EVENTS_ENABLED` | `GOOGLE_BOOKING_EVENTS_ENABLED` | ホストの画面・DB | — | — | 上と同じ |
| `EXPERIENCE_OTA_GUEST_DETAILS_ENABLED` | `OTA_GUEST_DETAILS_ENABLED` | DB、メール（1 年後の消去） | — | — | — |
| `EXPERIENCE_OTA_BOOKING_NOTIFICATIONS_ENABLED` | `OTA_BOOKING_NOTIFICATIONS_ENABLED` | push・DB | — | — | — |
| `EXPERIENCE_HOST_MAIL_ENABLED` | `HOST_MAIL_ENABLED` | ホストの画面・DB、メール | — | — | — |
| `EXPERIENCE_HOST_ACCOUNTS_ENABLED` | `HOST_ACCOUNTS_ENABLED` | ホストの画面・DB、メール。提供者の運営・旧 provider pages・記事連携の API とは併用不可 | `PAYOUT_ACCOUNT_CONSENT_VERSION` → `EXPERIENCE_PAYOUT_ACCOUNT_CONSENT_VERSION` | `STRIPE_PLATFORM_SECRET_KEY_REF` → `EXPERIENCE_STRIPE_PLATFORM_SECRET_KEY` | — |
| `EXPERIENCE_TRAVELER_ACCOUNTS_ENABLED` | `TRAVELER_ACCOUNTS_ENABLED` | ホストの画面・DB・Experienceホストアカウント（`HOST_ACCOUNTS_ENABLED`）。NIHO の audience は host console の基礎設定 | `TERMS_URL`（任意）→ `EXPERIENCE_TERMS_URL` | — | — |
| `EXPERIENCE_NIHO_ACCOUNT_STATUS_CHECK_ENABLED` | `NIHO_ACCOUNT_STATUS_CHECK_ENABLED` | ホストの画面・DB・Experienceホストアカウント、NIHO service audience | — | — | — |
| `EXPERIENCE_NIHO_IDENTITY_LOGIN_ENABLED` | `NIHO_IDENTITY_LOGIN_ENABLED` | ホストの画面・DB・NIHOアカウント状態確認・ホストまたは旅行者のNIHOログイン入口 | `NIHO_LOGIN_SERVICE_AUDIENCE`（NIHO Login専用のHTTPS audience） | — | — |
| `EXPERIENCE_TRAVELER_LINE_ENABLED` | `TRAVELER_LINE_ENABLED` | `TRAVELER_ACCOUNTS_ENABLED`。**NIHO の LINE プロバイダーの切替（2027-01）のあとに ON**（いまは LINE の同意画面に切替前のプロバイダー名が出て、LINE の `sub` はプロバイダーごとに違うので、いま作ったアカウントが切替後に別人扱いになりやすい） | — | — | — |
| `EXPERIENCE_HOST_NIHO_LOGIN_ENABLED` | `HOST_NIHO_LOGIN_ENABLED` | ホストの画面・DB・Experienceホストアカウント（`HOST_ACCOUNTS_ENABLED`）。NIHO の audience は host console の基礎設定 | — | — | — |
| `EXPERIENCE_NIHO_WRITER_ENABLED` | `NIHO_WRITER_ENABLED` | ホストの画面・DB・Experienceホストアカウント・NIHOログイン・DB記事公開元・記事認可API・Guide Admin API | `NIHO_ARTICLE_AUTHORITY_ORIGIN`、`NIHO_ARTICLE_AUTHORITY_AUDIENCE`、`NIHO_ARTICLE_LINKS_AUDIENCE` | — | — |
| `EXPERIENCE_HOST_TEAM_ENABLED` | `HOST_TEAM_ENABLED` | ホストの画面・DB・Experienceホストアカウント | — | — | — |
| `EXPERIENCE_HOST_TEAM_INVITATIONS_ENABLED` | `HOST_TEAM_INVITATIONS_ENABLED` | ホストの画面・DB・Experienceホストアカウント・ホストチーム・ホストの NIHO ログイン・ホストメール | — | — | — |
| `EXPERIENCE_HOST_SELF_REGISTRATION_ENABLED` | `HOST_SELF_REGISTRATION_ENABLED` | ホストの画面・DB・Experienceホストアカウント・ホストの NIHO ログイン・ホストメール | — | — | — |
| `EXPERIENCE_HOST_CONNECT_ONBOARDING_ENABLED` | `HOST_CONNECT_ONBOARDING_ENABLED` | ホストの画面・DB・Experienceホストアカウント（Stripe のキーは `HOST_ACCOUNTS_ENABLED` と同じ参照）。**本番では 3b（#725）が入るまで OFF**。[host-payouts.md](host-payouts.md) | — | — | — |
| `EXPERIENCE_HOST_STANDARD_ONBOARDING_ENABLED` | `HOST_STANDARD_ONBOARDING_ENABLED` | ホストの画面・DB・Experienceホストアカウント・ホスト公開API（Stripe のキーは `HOST_ACCOUNTS_ENABLED` と同じ参照）。**migration `0098` と `0099` とその runtime grants を先に適用**（3c-2 で `stagingOnly` を外し、本番でも ON にできる）。[host-payouts.md](host-payouts.md) | `HOST_INDEPENDENT_SALES_AGREEMENT_VERSION`（独立 10% の同意の版。必須） | — | — |
| `EXPERIENCE_HOST_AGENT_PAYOUTS_ENABLED` | `HOST_AGENT_PAYOUTS_ENABLED` | ホストの画面・DB・Experienceホストアカウント・受取口座の登録・ホストメール。送金の job・ホストの売上の「NIHO からの送金」・事務局の操作。販売の flag とは独立で、送金だけを止める非常停止になる。**migration `0097` とその runtime grants を先に適用**。[host-payouts.md](host-payouts.md) | — | — | — |
| `EXPERIENCE_HOST_AGENT_SALES_ENABLED` | `HOST_AGENT_SALES_ENABLED` | ホストの画面・DB・Experienceホストアカウント・ホストメール・ゲストメール・ホスト公開API・プラットフォームの Webhook（`MANAGED_SALES_WEBHOOKS_ENABLED`）・受取口座の登録。**本番はさらに送金の flag `EXPERIENCE_HOST_AGENT_PAYOUTS_ENABLED`**。[host-payouts.md](host-payouts.md) | `HOST_AGENT_SALES_AGREEMENT_VERSION`、`HOST_AGENT_RECEIVER_NAME`（受領者の正式名）、`HOST_AGENT_PAYOUT_DELAY_DAYS`（1〜30、省略で 3）。プラットフォームの口座は `MANAGED_PLATFORM_ACCOUNT_ID` | — | — |
| `EXPERIENCE_NIHO_SUPPORT_SALES_ENABLED` | `NIHO_SUPPORT_SALES_ENABLED` | 正規originに対応するStripeキーと、正式な同意版・販売者情報を使う。本番は [#712 の受入](release-acceptance.md#ホスト本人による登録712) 後に開放する。ホストの画面・DB・Experienceホストアカウント・ホスト公開API・プラットフォームの Webhook（`MANAGED_SALES_WEBHOOKS_ENABLED`）。[niho-support-sales.md](niho-support-sales.md) | `NIHO_SUPPORT_AGREEMENT_VERSION`（同意の版）、`NIHO_SUPPORT_SELLER_NAME`（販売事業者の名義）、`NIHO_SUPPORT_SELLER_PAGE_URL`（その特商法のページ）、`NIHO_SUPPORT_SELLER_REF`、`NIHO_SUPPORT_PLATFORM_ACCOUNT_ID`（`MANAGED_PLATFORM_ACCOUNT_ID` と同じでなければ起動しない）。**すべて必須で、20% の設定からは補わない** | — | — |
| `EXPERIENCE_NIHO_SUPPORT_PAYOUT_JOB_ENABLED` | `NIHO_SUPPORT_PAYOUT_JOB_ENABLED` | NIHOサポート販売・受取口座設定。正規originのジョブURLと指定サービスアカウントで OIDC を検証する | — | — | — |
| `EXPERIENCE_SEARCH_CONSOLE_JOB_ENABLED` | `SEARCH_CONSOLE_JOB_ENABLED` | DB。毎日の Search Console の取り込み（#950、[search-console.md](search-console.md)）。正規originのジョブURLと Experience の job 用サービスアカウントで OIDC を検証する。Search Console へは Cloud Run の実行用アカウントとして鍵なしで読む。**migration `0114` とその runtime grants を先に** | — | — | `EXPERIENCE_SEARCH_CONSOLE_JOB_AUDIENCE`＝正規origin＋`/internal/search-console/v1/run`、`EXPERIENCE_SEARCH_CONSOLE_JOB_SERVICE_ACCOUNT_EMAIL`＝`experience-jobs@<project>` |
| `EXPERIENCE_OCCURRENCE_ASSIGNMENT_ENABLED` | `OCCURRENCE_ASSIGNMENT_ENABLED` | ホストの画面・DB・完全代行の販売 | — | — | — |
| `EXPERIENCE_JAPANESE_SITE_ENABLED` | `JAPANESE_SITE_ENABLED` | ホストの画面・DB（配線のため。機能は公開サイト） | — | — | — |
| `EXPERIENCE_CHANNEL_WATCHDOG_ENABLED` | `CHANNEL_WATCHDOG_ENABLED` | ホストの画面・DB | — | — | `EXPERIENCE_CHANNEL_WATCHDOG_AUDIENCE`＝サイトの URL、`EXPERIENCE_CHANNEL_WATCHDOG_SERVICE_ACCOUNT_EMAIL`＝`experience-ota-watchdog@<project>` |
| `EXPERIENCE_CHANNEL_MANAGER_ENABLED` | `CHANNEL_MANAGER_ENABLED` | Admin（`ADMIN_SUPPORT_CONSOLE_ENABLED`）・DB | — | — | — |
| `EXPERIENCE_ADMIN_GOOGLE_LOGIN_ENABLED` | `ADMIN_GOOGLE_LOGIN_ENABLED` | Admin（`ADMIN_SUPPORT_CONSOLE_ENABLED`）・ホストの画面・DB（Google OAuth はホストの画面の配線が入れる）。NIHO の Admin トークンを使う API とは併用不可 | `ADMIN_ALLOWED_EMAILS` → `EXPERIENCE_ADMIN_ALLOWED_EMAILS`（`@niho.life` の小文字のアドレスを `;` で区切る） | — | — |
| `EXPERIENCE_OPERATOR_CLI_ENABLED` | `OPERATOR_CLI_ENABLED` | `EXPERIENCE_ADMIN_GOOGLE_LOGIN_ENABLED`（運営の CLI。[operator-cli.md](operator-cli.md)） | `OPERATOR_CLI_AUDIENCES` → `EXPERIENCE_OPERATOR_CLI_AUDIENCES`（受け入れる Google OAuth クライアント ID を `;` で区切る。gcloud の ID トークンは `32555940559.apps.googleusercontent.com`） | — | — |
| `EXPERIENCE_CHANNEL_RUNTIME_ENABLED` | `CHANNEL_RUNTIME_ENABLED` | 掲載先の設定（manager）、watchdog、DB | `CHANNEL_SUPPORTED_ADAPTERS` → `EXPERIENCE_CHANNEL_SUPPORTED_ADAPTERS`（短い書式） | — | — |
| `EXPERIENCE_RESOURCE_GOOGLE_ENABLED` | `RESOURCE_GOOGLE_ENABLED` | ホストの画面・DB（Google OAuth の 3 つはホストの画面の配線が入れる） | — | — | — |
| `EXPERIENCE_RESOURCE_GOOGLE_WATCH_ENABLED` | `RESOURCE_GOOGLE_WATCH_ENABLED` | リソースごとの Google | — | — | `EXPERIENCE_RESOURCE_GOOGLE_WEBHOOK_URL`＝サイトの URL ＋ `/api/google/calendar/watch` |
| `EXPERIENCE_AIRBNB_GOOGLE_SETUP_ENABLED` | `AIRBNB_GOOGLE_SETUP_ENABLED` | ホストの画面・DB（Google OAuth は上と同じ） | — | — | — |
| `EXPERIENCE_AIRBNB_GOOGLE_ACTIVATION_ENABLED` | `AIRBNB_GOOGLE_ACTIVATION_ENABLED` | Airbnb×Google の設定（SETUP） | — | — | — |
| `EXPERIENCE_AIRBNB_GOOGLE_DELIVERY_ENABLED` | `AIRBNB_GOOGLE_DELIVERY_ENABLED` | OTA の runtime | — | — | — |
| `EXPERIENCE_AIRBNB_GOOGLE_OBSERVATION_ENABLED` | `AIRBNB_GOOGLE_OBSERVATION_ENABLED` | Airbnb×Google の反映（DELIVERY） | — | — | — |

- OTA の 2 つ（#194）は、OTA の予約の取込みそのものは開かない（取込みは channel runtime の設定のまま）。`0036` を先に適用する。[外部予約台帳](ota-external-reservations.md)の「予約者の情報（#194）」「ホストへの通知（#194）」。
- ホストへのメール（#194、オーナー決定 2026-11-01）：ログインのときに NIHO の確認済みのメールを写し、設定 › 通知で宛先を変えられ、新しい予約・取消・日時変更をメールでも知らせる。メールはメール job が送るので、メール（`EXPERIENCE_GUEST_MAIL_ENABLED`）が要る。新しい Secret・Scheduler・サービスアカウントは無い。**`0038` を新しいコードより先に適用する**（予約の確定・取消と OTA の台帳の transaction が、宛先の表を読んで行を積むため。フラグが off でも読む。off の間は宛先が 1 件も無いので行は積まれない）。[guest-booking.md](guest-booking.md) の「ホストへの通知」。
- ホストのアカウント（ADR 0003、[host-accounts.md](host-accounts.md)）の `HOST_ACCOUNTS_ENABLED` は、`/host` のログインを NIHO から Experience 自前のメールのログインリンクに切り替える。リンクはメール job が送るので、メール（`EXPERIENCE_GUEST_MAIL_ENABLED`）が要る。ホストの NIHO トークンを NIHO へ送る既存flag（`PROVIDER_OPERATIONS_API_ENABLED`・`PROVIDER_PAGES_API_ENABLED`・`HOST_ARTICLE_LINKS_ENABLED`）と同時には ON にできず、配備前の検査で止まる（表に無い `HOST_SUPPORT_*`・`EXPERIENCE_FEE_SUMMARY_API_ENABLED` も、起動時に止まる）。予約付き通訳は `TRANSLATE_API_ENABLED` で現役OWNERと予約の所属を照合し、Host AccountではNIHOサービス認証で接続する。予約なし通訳は別の `TRANSLATE_STANDALONE_API_ENABLED` を使い、現OWNERを再確認するserver-to-server APIだけを呼ぶためHost Accountsと併用できる。**`0064` と `0065` を先に適用する**。この方式では受取口座を Stripe へ直接照会し、OWNER が Experience で口座の利用に版付きで同意する（3 段目）。そのため表は `PAYOUT_ACCOUNT_CONSENT_VERSION`（同意文の版。文言を変えたら版を上げる）と Stripe のプラットフォームのキー（予約・入金と同じ参照）をこのフラグに求める。起動時の検査が両方を必須にするのは `HOST_PUBLICATION_API_ENABLED` も ON のときだが、表は先に求めて、公開 API を後から開けても欠けないようにする。公開 API はこの方式では NIHO を呼ばない（NIHO の audience は host console の基礎設定として残る）。新しい Scheduler・サービスアカウントは無い。
- ホストの NIHO アカウントでのログイン（Epic [#591](https://github.com/niho-life/niho-experience/issues/591)）の `HOST_NIHO_LOGIN_ENABLED`（既定 OFF）は、`/host` の入口を「NIHO アカウントでログイン」1 ボタンにする。NIHO は本人確認だけに使い（code を交換 → `identity` → 接続をすぐ解除）、NIHO のトークンはセッションにもサーバーにも残さない。セッションと結び付け（migration `0083` の `host_account_identities`）は Experience の DB なので、`HOST_ACCOUNTS_ENABLED` が前提（flag 表と起動時の検査の両方が止める）。メールのログインリンクは画面から外れるが route は残る（`/host/auth/sign-in?method=email`）。**`0083`・`0084` を先に適用する**。招待メール（`/host/auth/invite`）は同じメール job が送る（`EXPERIENCE_GUEST_MAIL_ENABLED` が前提）。ON にする前に、NIHO 側（niho-coliving/niho-app#20305・#20306。`exchange` が `authTime` を返すこと。返さない NIHO ではログインできない＝fail closed）が本番に入っていること、結び付けた NIHO アカウントで stg の受入（1 ボタンで `/host` と `/write` に入る・空の NIHO アカウントで未登録の案内・iOS のホーム画面アプリでの往復）が済んでいることを確かめる。**本番の flag は受入の後にオーナーが開ける。**
- NIHOアカウントの状態確認（#627）の`NIHO_ACCOUNT_STATUS_CHECK_ENABLED`（既定OFF）は、Host Account／Writer／Travelerの既存セッションを最大15分の間隔でNIHOサービス認証により照会する。**migration `0087` を先に適用し**、niho-app [#21003](https://github.com/niho-coliving/niho-app/pull/21003) のsource SHA `e0f6b4ee9174b45398d9921e0e41856676f470ef`・export hash `e80a1e9db760f73f51ca5076e64232af0bd80250f0f6baf0989521117b1dd7bf` を固定してmerge・stg配備し、停止・復帰・統合・ID衝突・API停止時の動作を合成IDで受け入れてからflagをONにする。Experienceのconsumer契約v1.0.0はniho-app #21003でmainへmerge済みだが、NIHO sourceのstg配備と受入まではOFFを保つ。
- Admin のログイン（ADR 0003 の 4、[admin-auth.md](admin-auth.md)）の `ADMIN_GOOGLE_LOGIN_ENABLED` は、`/admin` のログインを NIHO の Admin session から、`niho.life` の Google アカウントと Experience の許可リスト（`ADMIN_ALLOWED_EMAILS`）に切り替える。セッションは Experience の DB に置き、NIHO を呼ばない。**`0066` を先に適用し**、Google Cloud コンソールで Experience の OAuth クライアント（`EXPERIENCE_GOOGLE_CLIENT_ID`）の承認済みリダイレクト URI に `https://travel.niho.life/admin/auth/google/callback` を操作者が追加してから ON にする（コードからは変えない）。NIHO の Admin トークンを送るフラグ（`ADMIN_SUPPORT_READ_API_ENABLED`・`ADMIN_SUPPORT_CASE_API_ENABLED`・`ADMIN_OPERATIONS_API_ENABLED`・`EXPERIENCE_ASSISTED_LAUNCH_API_ENABLED`・`EXPERIENCE_FEE_SUMMARY_API_ENABLED`。どれも表に無い）と同時には起動しない。この方式では `NIHO_FIREBASE_WEB_API_KEY` は Admin に使わない（ホストの画面の基礎設定として残る）。終わったセッションはメール job が消す。
- 日本語サイト（#59）の `JAPANESE_SITE_ENABLED` は、公式配備の表に載せただけで、既定は OFF（`STG_` / `PROD_` とも未設定）。ON にするのは、日本語の文言（このリポの `ja-static-copy.ts`。`EXPERIENCE_PUBLICATIONS_ENABLED` の環境では NIHO の release は使わない）をオーナーが確認し、実機確認が済んでから、専用の変更で行う（[localization-consumer.md](localization-consumer.md)「有効化の前に確かめること」）。
- OTA の枠管理（#194、[ota-runtime.md](ota-runtime.md)、[ota-google-channel-flow.md](ota-google-channel-flow.md)）の 9 つは、すべて既定 OFF。**今はどの variable も作らない**（`STG_` / `PROD_` とも未設定のまま）。
  - `CHANNEL_WATCHDOG_ENABLED` は、これまで表に無く stg・本番の workflow に直接書かれていたが、表へ移った。variable 名は同じなので、既存の `STG_CHANNEL_WATCHDOG_ENABLED` / `PROD_CHANNEL_WATCHDOG_ENABLED` はそのまま使える（Cloud Run に付く 3 つの環境変数の名前と値も以前と同じ）。
  - `CHANNEL_SUPPORTED_ADAPTERS` は短い書式だけを受け付ける：`site/adapter@version=能力(+能力)` を `;` でつなぐ（例 `GetYourGuide/gyg-browser@1=observe+close+open`）。能力は `observe`・`readReservations`・`close`・`open`・`create`。`--set-env-vars` の区切りになるので、値にカンマ・空白を持てない（JSON の書式は配備では使えない）。
  - runtime は manager（掲載先の設定）・watchdog・adapters を要る。新しい OPEN の保留（heartbeat の途絶後の `open_hold_since`）を watchdog がするため、watchdog 無しでは開かない。manager は Admin を要るので、runtime には `ADMIN_SUPPORT_CONSOLE_ENABLED` も要る。
  - Google の watch の webhook（`EXPERIENCE_RESOURCE_GOOGLE_WEBHOOK_URL`）は workflow がサイトの URL から入れる。variable は無い。
  - **有効化の順序**（どれも variable を変えて配備するだけ。止めるときは variable を消して新しい候補を作る）：
    1. `CHANNEL_WATCHDOG_ENABLED`（配備・昇格のあとで Cloud Scheduler `experience-ota-watchdog` を再開する。[ota-runtime.md](ota-runtime.md)「クラウド watchdog」）
    2. `CHANNEL_MANAGER_ENABLED`
    3. `CHANNEL_SUPPORTED_ADAPTERS` と `CHANNEL_RUNTIME_ENABLED`（最初は読取りと開閉だけ。`create` は付けない）
    4. `RESOURCE_GOOGLE_ENABLED`（watch は `RESOURCE_GOOGLE_WATCH_ENABLED` で別に開く）
    5. Airbnb×Google を `AIRBNB_GOOGLE_SETUP_ENABLED` → `AIRBNB_GOOGLE_ACTIVATION_ENABLED` → `AIRBNB_GOOGLE_DELIVERY_ENABLED` → `AIRBNB_GOOGLE_OBSERVATION_ENABLED`
  - 本番は stg の受入のあとで、同じ順に開く。
- 「ホストの画面・DB」は本番では `enable_host_calendar=true`（と `PROD_HOST_CALENDAR_READY=true`）。サイトの URL は `https://travel.niho.life`、`<project>` は `niho-app-prd`。
- `PROVIDER_PAGES_API_ENABLED` はlegacy NIHO provider-pages consumerのflagで、Experience商品・原稿・写真・公開には使用しない。新しい販売フローではOFFを維持する。
- `PROVIDER_OPERATIONS_API_ENABLED` は旧NIHO予約の一覧・詳細・承認/辞退/取消／返金・メッセージなど、NIHOが引き続き所有する予約運営業務の限定APIだけを扱う。NIHO本番に `APP_CONNECT_WEB_ORIGINS` と許可されたservice identityを設定し、契約と旧予約権限をstgで受け入れてから開く。Experienceの商品・原稿・写真・公開は `EXPERIENCE_HOST_PUBLICATION_API_ENABLED` が使うExperience BFFだけで行う。NIHOのtokenはExperience serverだけで扱う。旧 `niho.life/experiences/provider` 転送はNIHO Web側の別配備。
- 新しいExperience商品を開くには、NIHOapp #19712のHost v1 APIとservice identity allowlistを先にstagingへ配備し、同一source hash、current identity、Connect一致・readiness・再利用同意を合成アカウントで受け入れる。Experience DB migration `0047` とruntime grants、GCS media bucket／IAM、承認済み掲載同意文、`SITE_URL`、NIHO audienceを設定する。その後 `PROD_PUBLICATIONS_ENABLED=true` と `PROD_HOST_PUBLICATION_API_ENABLED=true` を別々に段階設定する。NIHO Host v1が未配備の間はどちらもOFF。`EXPERIENCE_GUEST_BOOKING_ENABLED` と `BOOKINGS_ENABLED` は予約・Stripe受入の別ゲート。
- `GUEST_QUESTIONS_ENABLED` はExperience DB所有の「Ask the host」と質問返信を表示する場合だけ使う。NIHO提供者APIのメッセージ画面と併用できないため、`PROVIDER_OPERATIONS_API_ENABLED` と同時には有効化せず、配備前検査で拒否する。提供者APIを使う受入では、NIHO API上のメッセージ一覧・返信を受け入れる。
- 設定の形：同意の版は英数字と `._:+-` の 1〜100 字。From・Reply-To はアドレスか `表示名 <アドレス>`（カンマ・`"`・`<>` なし）。URL は小文字の host の https。VAPID の公開鍵は base64url の P-256、subject は `mailto:` か https。`--set-env-vars` の区切りになるカンマは、どの値にも入れられない。
- 各 Secret は Secret Manager に作り、実行 ID `experience-runtime` にその Secret だけの `secretAccessor` を付けてから参照を入れる。値と接続情報は GitHub の variable・PR に書かない。
- job（メール・push・Google）を開くフラグは、呼び手の Cloud Scheduler と、上の名前のサービスアカウント（project の role なし、このサービスの `run.invoker` だけ）を先に作る。workflow はそれらを作らない。
- 順番：設定と Secret の参照を先に入れ、最後にフラグの variable を `true` にする。`candidate` → 候補 URL で確認 → 同じ variable のまま `promote`。止めるときはフラグを `false` に戻して新しい候補を作るか、前の revision に traffic を戻す。

**NIHO完全代行の試験販売**のコードを配備する前に、`0069`（提供者の公開プロフィール）・`0070`（完全代行の販売条件）とruntime grantsを適用する。既存商品の公開・予約処理もこれらのテーブルを参照するため、試験販売をOFFのまま配備する場合も先に適用する。試験販売を開くには、NIHO-platformのアカウント用Webhookを正規サイトの `/api/experience/stripe/platform-webhook` に登録し、署名秘密はConnect用と分けてSecret Managerへ登録する。イベントと販売者・委託の確認項目は [体験ごとの販売プランと精算](experience-sales-plans.md) を参照する。

翌月末払いのコードを配備する前に、`0071`（提供報酬の支払条件）を適用する。既存の販売条件と予約の記録は保持し、固定日数を記録済みの予約はその日数で精算する。

Experience用の制限付きキーは既存のConnect権限を保ち、NIHO-platform自身のCheckout SessionsとCharges and Refundsの書込み、Payment Intentsの読取りを許可する。Payment Intentsの読取りは、予約台帳にまだ結び付いていない異議申立ての取引元を照合するために使う。

`PROD_MANAGED_SALES_WEBHOOKS_ENABLED=true` でWebhookの設定を配備し、販売条件を確認した1件を事務局で公開する配備では `PROD_MANAGED_SALES_ENABLED=true` も設定する。完全代行の新規受付を止める場合は、販売のフラグを `false` にして候補を作り直す。受付済みの予約の決済確定・返金・精算に使うため、Webhookのフラグと口座・署名秘密の参照は維持する。

完全代行の申込・確定・取消を受け取る事務局の窓口は `PROD_MAIL_REPLY_TO` に設定する。提供者の確定・取消の宛先は、許諾済みの通知先を確認し、Secret Manager に `{"商品ID":"提供者のメールアドレス"}` のJSONとして保存する。実行用サービスアカウントにこのSecretの読取権限を付け、`PROD_MANAGED_PROVIDER_MAIL_RECIPIENTS_REF` にはSecret名と数値versionの参照だけを設定する。既存予約の通知を続ける場合は新規受付停止後もメールジョブとこの参照を維持する。同じ宛先をホストアカウントと体験別設定の両方に登録すると、それぞれの経路から通知される。

**フラグを足すとき**（paneB-1・paneB-2 など）：`scripts/deploy/runtime-flags.mjs` の `FLAGS` に 1 項目（Cloud Run の名前、variable、前提、設定・Secret、workflow が入れる値）、`deploy-runtime-flags.test.ts` の `CONFIG_KEY` に 1 行、この表と [stg の表](host-calendar-staging.md#機能のフラグ84) に 1 行。workflow は変えなくてよい。

`EXPERIENCE_PUBLIC_API_VERSION` は初期値 `1.0` を固定する。`1.1` はNIHO側のAPI契約PR #31 と連携B、集合概要を返すniho-app PR #19267が取り込まれた後、stgとprodのv1.1エンドポイントを `verify:live -- --api-version 1.1 --expect-private-meeting-slug <公開概要を持つAFTER_BOOKING合成slug>` で確認し、提供者bio・写真alt・`meetingOverview` と、非公開集合情報が応答に無いことを合成データで確かめてから、専用の変更PRでだけ有効化する。`1.2` はNIHO側の公開カタログ・checkout契約（niho-app #19160/#19161）が取り込まれた後、stgとprodでテーマ・開催日フィルターを `verify:live -- --api-version 1.2 --region kamakura --theme FOOD --available-on <開催予定日> --expect-slug <当日開催の合成slug> --expect-theme-excluded-slug <別テーマで当日開催のslug> --expect-date-excluded-slug <同テーマで別日開催のslug> --expect-private-meeting-slug <公開概要を持つAFTER_BOOKING合成slug>` で確認し、UTM・DNT・checkoutエラーを合成E2Eで検証してから、専用の変更PRでだけ有効化する。API未配備の環境では `1.0` のままにする。

`verify:live` は認証なしの公開GETだけを呼び、Checkoutを作成しない。v1.1/v1.2は指定した合成商品が基本一覧にあり、空でない概要・`AFTER_BOOKING`・`meetingPoint: null` を確認できなければ失敗する。空一覧や概要が全件nullの結果では有効化できない。v1.2を切り替える前に、さらにstg限定の安全な予約検証を行う。

1. NIHO stgに検証専用の合成体験・開催枠（本番・一般公開には出さない）と、Stripe test modeのテスト用PaymentEntityを準備する。本番口座・実旅行者の情報を使わない。
2. DNTを無効にしたブラウザで、4つの許可済みUTM値がある体験URLから予約を送る。予約リクエストにUTM4項目だけが含まれ、NIHO stgの合成予約行で同じ値を確認する。URL・Checkout応答・Umami送信・ログにUTMや予約情報が混ざらないことも確認する。
3. DNTを有効にして別の合成予約を送り、リクエストと予約行のどちらにもUTMがないこと、通常どおり予約導線が進むことを確認する。
4. Stripe test mode上の予約をstg運用手順で取り消し、必要な返金まで確認する。確認結果はSHA・合成slug・操作結果だけを非公開の受入記録に残し、予約token・Checkout URL・ゲスト情報は記録しない。

このstg確認が完了するまで、公開API版を `1.2` に切り替えない。テスト予約ができない環境では、v1.2の公開GET確認だけを根拠に切り替えず、NIHO側の安全な予約検証経路を整えてから再開する。

## `travel.niho.life` の入口（本番revisionを昇格前に準備）

| 層 | 作るものと値 | 確認 |
| --- | --- | --- |
| GCP | 既存 `nihoapp-prd-cf-https-fr` と `nihoapp-prd-cf-urlmap` を使う。新しい `asia-northeast1` serverless NEGとHTTPS backend serviceを作り、`travel.niho.life` 専用host rule/path matcherを追加する。forwarding rule・static IPv4・ALBは増やさない | `Host: travel.niho.life` でトップと静的assetが200。既存hostの経路に変化がない |
| TLS | Certificate ManagerのDNS authorizationで `travel.niho.life` の証明書を発行し、既存 `nihoapp-prd-cf-cert-map` に専用hostname entryを追加する。DNS authorizationのCNAMEだけCloudflare DNSへ追加する | 証明書がactive、TLS hostnameが一致、HTTPが既存redirect経由でHTTPSへ転送 |
| Cloudflare | `travel` のA recordを既存Cloudflare向けALB IPv4へ向け、proxyを有効にする。SSL/TLSはFull (strict)。既存 `niho.life` / `app` / `api` のDNSは触らない | DNS、TLS、`cf-ray`、ALB access logを突合 |
| cache | この hostname の既定は bypass。後順位の例外 rule として `/_next/static/*` のみ cache eligible。`/experiences/*/book`、`/booking/*`、`/preview/*`、API、HTML は常に bypass。`/_next/image` は初回は bypass | 予約関連の `Cache-Control: private, no-store`、`CF-Cache-Status` が `HIT` でないことを確認 |
| origin protection | 販売前に Cloud Run ingress を `internal-and-cloud-load-balancing` にし、`run.app` の直アクセスが拒否されることを確認。候補revisionの検証を ALB 経由に切り替えたworkflowを同時に入れる | `run.app` でアクセス不可、ALB経由は正常 |

ALB/DNSは、この文書と [NIHO Travel のホスト名切替手順](travel-domain-cutover.md) の設定とGoogle Cloudの[Cloud Run custom domain手順](https://cloud.google.com/run/docs/mapping-custom-domains)、[revisionの段階切替](https://cloud.google.com/run/docs/rollouts-rollbacks-traffic-migration)、Cloudflareの[cache rule順序](https://developers.cloudflare.com/cache/how-to/cache-rules/order/)を照合して適用する。既存URL mapへhost ruleを追加する前に全host/path ruleを保存し、`travel.niho.life` だけに新経路を加える。DNS cutover前にレコードの値とIDを保存し、切戻しはexperience用host ruleとDNS recordだけを戻す。共有ALBのforwarding ruleや既存host ruleは削除しない。

## NIHO の実APIとの整合

連携Aの [#19137](https://github.com/niho-coliving/niho-app/pull/19137) を merge・stg配備し、契約 [#26](https://github.com/niho-life/niho-experience/pull/26) を取り込んでから、`npm -C packages/api-client run verify:live -- --origin https://app-stg.niho.life` を実行する。検証環境に公開した合成商品と開催枠がない場合、空一覧は契約不一致ではなくfixture不足として記録する。

NIHOapp側の変更は連携Aの担当へ集約する。stg と本番の `EXPERIENCE_SITE_ALLOWED_ORIGINS` には切替前にそれぞれ新旧の exact origin を登録し、受入後に旧 origin を外す。GET availability と POST checkout の path/method だけ CORS を許し、ワイルドカードや資格情報付きCORSを使わない。`EXPERIENCE_SITE_PUBLIC_ORIGIN` は、承認済み原稿が本番ホストで表示されるまで**未設定**とする。この変数を入れると NIHO側の canonical・sitemap・中断時の戻り先が新サイトへ切り替わるため、両側を同時にreadbackする。env の反映は [NIHO連携runbook](https://github.com/niho-coliving/niho-app/blob/main/ops/runbooks/experience-site/experience-site-integration.md) と Cloud Run manifest の経路を使う。

Admin代理公開は、現在のAdmin session検証とExperience migration `0058`・`0061`、runtime grantsを受け入れてから `ADMIN_SUPPORT_CONSOLE_ENABLED`、`PUBLICATIONS_ENABLED`、`HOST_PUBLICATION_API_ENABLED` を有効化する。Experienceホストアカウントの販売者は、代理公開の実行時に登録済み口座をStripeへ直接照会し、現在のOWNERによる口座利用同意を確認する。旧NIHOアカウントに紐づく販売者では、従来どおり販売者本人のHost画面で取得した5分以内の確認結果を使う。口頭または書面での販売者確認、掲載同意version、写真権利は両経路で確認する。

## 個別ゲートと切戻し

| ゲート | 開く前の証跡 |
| --- | --- |
| 表示 | 本番候補で mock/pilot fixture が出ず、`/preview/states` と `/preview/checkout` が404。公開APIは掲載済みだけ。モバイル・デスクトップと主要エラー表示、商品原稿・写真許諾を確認 |
| 予約・販売 | 合成提供者と Stripe test の掲載→予約→決済→確定→予約一覧→売上→返金、販売者/口座/条件、停止・期限切れ・再送を確認。P-01/02の実条件、サポート窓口、販売開始判断者が確定してから `BOOKINGS_ENABLED=true` と NIHO側受付を開く |
| 検索 | canonical・sitemap・robots、公開原稿と写真、計測の公表が揃ってから `SITE_INDEXING=allow`。販売開始とは別に判断。**オーナー決定（2026-11-07）で開いた**。本番は Umami・GA4 とも未設定で、公表が要る計測は無い（入れる時は下の「計測」の順で公表を先に行う）。体験詳細の canonical は NIHO 側の `EXPERIENCE_SITE_PUBLIC_ORIGIN` の切替までは NIHO の企画ページを指す |
| Guide CMS公開元 | [database flagゲート](guide-cms.md#database-flagを開く前のゲート)をstagingで満たし、migration/private bucket/現行ホストログインのactive OWNER/移行件数を照合してから、専用の配備変更でだけ `DATABASE_GUIDE_PUBLICATIONS_ENABLED=true` を設定する。DB公開元は `EXPERIENCE_GUIDE_PUBLIC_SOURCE=database` と専用 `GUIDE_MEDIA_BUCKET` を使う。DB/storage障害時にstaticへfallbackせず、CloudflareがHTML・sitemap・mediaをcacheしないことを確認する。書込み開始後の切戻しは、同じDB schemaとpublicationを読める既知revisionへのtraffic rollbackとする。旧Editor公開・preview経路と設定は#480で撤去済み。記事はExperienceの`/write`から作成する |
| 外部提供者 | [ホスト本人による登録の受入](release-acceptance.md#ホスト本人による登録712) 後に `PROD_HOST_SELF_REGISTRATION_ENABLED` と口座接続を開放 |
| ホストの画面 | NIHO 側の接続（niho-app #19282、#19283）の本番配備と [#92](https://github.com/niho-life/niho-experience/issues/92) の受入の後にだけ `enable_host_calendar=true` の候補を昇格する |
| 計測 | NIHOのプライバシーポリシーに Umami Cloud の送信内容・目的・保存期間を追記し、同意方針の確認後だけ `UMAMI_WEBSITE_ID` を設定。previewには設定しない |

**検索公開の例外配備（2026-11-07、オーナー承認）**：この時点の `main` は #410（公開カタログ・詳細の読み元を Experience publication へ切替、旧NIHO商品へ fallback しない）を含み、本番は `PROD_PUBLICATIONS_ENABLED` が未設定のため、workflow で配備すると一覧が空になる。そのため、稼働中の revision `niho-experience-00023-res`（commit `fa26a76e291f`、実行用 digest `sha256:8e8d503a8e0dffbab0b52ec44648769b99bf909e35e754827c3e2afa11b0d5b1`）と同じイメージ・同じ設定で、`SITE_INDEXING=allow` だけを変えた revision `niho-experience-00025-lav`（tag `search-fa26a76e`、label `change=search-indexing`）を `gcloud run services update --no-traffic` で作り、robots.txt・sitemap・各ページの `robots`・2件目の詳細の404を候補URLで確かめてから100%へ昇格した。切り戻しは `00023-res` へ traffic を戻す。次の workflow 配備（#410 の受入後に `PUBLICATIONS_ENABLED` を開く時）は、workflow の `SITE_INDEXING=allow` を引き継ぐ。

緊急停止はまず NIHO の掲載/受付を止め、サイト側も `BOOKINGS_ENABLED=false` の安全revisionへ戻す。サイトのtrafficを直前revisionへ戻しても、成立済み予約・返金は NIHO の予約一覧と台帳で追う。Cloud Run trafficの変更後に revision、100% の配分、トップ/詳細/予約停止、NIHO側の予約一覧・返金導線をreadbackする。停止・切戻し・再開の日時とSHAを #15 に残す。


## 記事連携を開く設定

新しい設定も`runtime-flags.mjs`の同じ検査・固定版参照・revision readbackを使う。GitHub variableはstagingで`STG_`、productionで`PROD_`を付け、未設定はOFF。実値・token・未公開原稿をIssue/PRへ書かない。

| variable（prefixを省略） | 開くもの | 必要な設定 |
| --- | --- | --- |
| `ARTICLE_AUTHORITY_API_ENABLED` | 現在OWNER確認API | DB、`ARTICLE_AUTHORITY_SERVICE_ACCOUNT_EMAILS`、`NIHO_ARTICLE_AUTHORITY_ORIGIN` / `AUDIENCE` |
| `GUIDE_ADMIN_API_ENABLED` | NIHO Admin BFFからの限定writer/category管理API | ホストの画面・DB、`GUIDE_ADMIN_AUDIENCE`（Cloud Run service URL）、`GUIDE_ADMIN_SERVICE_ACCOUNT_EMAIL`（NIHO API runtime SA 1つ） |
| `HOST_ARTICLE_LINKS_ENABLED` | ホスト設定のNIHO正本への招待・取消 | ホスト画面、`NIHO_ARTICLE_AUTHORITY_ORIGIN`、`NIHO_ARTICLE_LINKS_AUDIENCE` |
| `NIHO_WRITER_ENABLED` | NIHO writerの初回hst作成、`/write`、writer/host双方の記事連携S2S | ホスト画面、DB、ホストアカウント、NIHOログイン、DB記事公開元、`NIHO_ARTICLE_AUTHORITY_ORIGIN` / `AUDIENCE`、`NIHO_ARTICLE_LINKS_AUDIENCE`。migration `0086` とNIHO #20737およびhost S2S provider routeを先行配備 |
| `DATABASE_GUIDE_PUBLICATIONS_ENABLED` | 公開元をExperience DBへ切替 | DB、専用private bucket名の`GUIDE_MEDIA_BUCKET` |


許可サービスアカウントはセミコロン区切りで複数を指定する。gcloudのカンマ区切りと衝突せず、単一のenv値として渡し、runtimeでも同じリストを解釈する。NIHOが記事認可APIとGuide Admin APIを利用する配備では、両APIの受信audienceに同じCloud Run URL（`GUIDE_ADMIN_AUDIENCE`）を使う。記事認可APIのみを配備する場合の受信audienceは固定site URL。ホスト用`NIHO_ARTICLE_LINKS_AUDIENCE`はNIHOの既存writer resolver用audienceと一致させ、サービス専用の`NIHO_ARTICLE_AUTHORITY_AUDIENCE`と混同しない。

NIHO API → Experience API → 相互認証と合成の負例確認 → ホスト入口 → 公開元切替の順で開く。カテゴリ/writer管理には、NIHO Admin BFFが配備済みでExperienceの限定Guide Admin APIを呼べる状態を先に確認し、`GUIDE_ADMIN_API_ENABLED` はNIHOの正規runtime service accountだけを許可してから開く。writer解除・取消・OWNER変更・体験停止の次読取、既存カテゴリ停止後の記事維持、公開停止後の写真404、依存障害での関連表示非表示を確認する。owner指示により画面受入・実機操作は省略できる。Secret値の用意は各repoのowner専用手順に従い、AIが値を取得・表示しない。

公開元flagをOFFにすると空のstatic経路になるため、`/write`で実書込みを始めた環境の切戻しには使わない。既存runbookで、同じDB schemaとpublicationを読める固定revisionへtrafficを戻す。公開記事・旧下書き・招待履歴を消さない。新しい定期job・Schedulerは追加しない。

### 予約受付前の edge と候補の経路（#471）

正規 origin は本番 `https://travel.niho.life`、staging `https://travel-stg.niho.life`。Cloudflare proxy → niho.life 専用の Authenticated Origin Pull 証明書を検証する既存 ALB → 同一環境の serverless NEG → Cloud Run の順に通す。staging の backend service と NEG は `niho-app-stg` に置き、既存の `niho-app-prd` frontend から参照する。アプリ・DB・Stripe の環境は混ぜない。

Cloud Run ingress は両環境とも `internal-and-cloud-load-balancing`。`run.app` に CF ヘッダーを偽装しても公開経路にはならない。ALB IP の直アクセスもクライアント証明書なしでは拒否する。証明書検証を省略した疎通確認は受入に数えない。

本番候補は `travel-candidate.niho.life`、staging の構成確認には従来の `experience-stg-candidate.niho.life` を使う。各 NEG が固定 `candidate` タグを参照する。候補は Cloudflare でも GET/HEAD に制限し、アプリは予約フォームと更新要求を拒否する。候補は `X-Robots-Tag: noindex, nofollow`、robots.txt は全面拒否。候補の sitemap は本番 URL の readback 用。workflow は候補作成後に alias を設定し、固定の run タグと alias が両方とも対象 revision を指すことを workflow 内の readback で照合する。alias が別候補へ移っていたら promote は止まる。環境ごとの concurrency は継続し、既存の安定 traffic は候補作成で動かさない。

`STG_HOST_SERVICE_URL`、staging の Google OAuth redirect、Stripe TEST webhook、Scheduler URI/OIDC audience を正規 origin にそろえる。旧 run.app の OAuth redirect は移行確認後に削除する。Guide Admin の Cloud Run audience のように Google のサービス認証が明示的に run.app を使う設定は別であり、機械的に書き換えない。

受入は、通常の Chrome から staging 予約入力→Stripe TEST決済→確定→取消／返金を行い、偽装ヘッダー付きも含む直 origin 拒否、候補 POST 拒否、正規経路でのログイン／メール／webhook／ジョブを確認する。
### 予約受付の開始・停止

`PROD_BOOKINGS_ENABLED` は未設定または `false` で停止、`true` で受付。`PROD_GUEST_BOOKING_ENABLED=true` とホスト機能が必須で、機能別の依存設定も通常どおり検証する。公開商品の価格・日程・販売者・受取口座・集合案内、staging の決済／取消／返金、専用 LIVE webhook とメール、origin 制限を受け入れた後に設定する。

切替は公式 workflow の candidate → readback → promote で行う。候補作成時と promote 時に switch を同じ値で照合するため、変数を書き換えただけでは既存 revision の受付は変わらず、異なる値で作った候補の promote も止まる。緊急停止も `false` にして停止用候補を配備する。候補の専用 edge は読み取りのみとし、開始前の受付経路にはしない。

2026-11-08のDinner公開では、保存済みの販売条件での公開と既存NIHO・GetYourGuideとの併売をオーナーが個別に承認した。併売はこの商品だけの例外で、既存枠の停止・同期を受付開始の前提にしない。商品条件と許諾の確認は[登録引き渡し表](content/registration-handoff.md)に記録する。

受付開始の配備は [candidate run 42387874462](https://github.com/niho-life/niho-experience/actions/runs/42387874462) → [promote run 42388212552](https://github.com/niho-life/niho-experience/actions/runs/42388212552)。SHA `306613ac0228a33dab1da93eadba911f39c65a21`、revision `niho-experience-00038-but`、実行用digest `sha256:191a4c8b99d5ed3cee19cdf5b93ab1909d936fe5b22f289b931e4549b69da0ae`。100% traffic、`BOOKINGS_ENABLED=true`、`EXPERIENCE_GUEST_BOOKING_ENABLED=true`、正規SITE_URL、制限済みingressを読戻した。通常Chromeの本番予約フォームで初回11月14日18時・定員8の選択と、大人1名＋子ども1名の合計42,000円を確認した。本番での実決済は行わず、決済〜取消・返金・精算の通し確認はStripeサンドボックスで完了している。

ADR 0002・0003への移行後は、成立済み予約・返金・精算をExperienceの `/host/bookings`・`/host/sales` と専用DBで追う。この運用を、上に残る旧NIHO正本の切戻し説明より優先する。個別商品の緊急停止はOWNER画面の「販売を停止」で新しい販売を止める。既存予約を自動で取り消したり、公開snapshot・口座・Stripe webhook・メール設定を削除したりしない。

全サイトの受付を止める場合は `PROD_BOOKINGS_ENABLED=false` の公式候補を確認して昇格する。配備を待てない障害時は、停止設定を受け入れ済みの直前revision `niho-experience-00035-faj`（SHA `91f26401ac5583c4d16bc5689727a5b2b6cfbd85`）へtrafficを戻す。これは同じDB・Webhook・返金と通知の処理を維持し、ゲストの新規受付だけを止められる版である。停止後は100% traffic、受付OFF、公開商品の表示、成立済み予約と返金導線を読戻し、時刻・SHA・操作を #15 に記録する。再開も受付ONの候補を公式手順で再確認する。

## ホストの受取口座（Stripe Express）の前提（Epic #700 段階 3a、#710）

`EXPERIENCE_HOST_CONNECT_ONBOARDING_ENABLED` を ON にする前に、次をそろえる。設計は [host-payouts.md](host-payouts.md)。**本番は 3b（#725）が入るまで OFF のまま**にする（登録した口座では、まだお金を受け取れない）。

1. migration `0095` と、その runtime grants（**コードより先に適用する**。メール job の新しい段は flag が OFF の間は動かないので、0095 より先にコードが配備されても失敗しないが、flag を ON にする前に必ず適用する）（`experience_connect_accounts`：INSERT と `stripe_account_ref` の UPDATE だけ、DELETE なし。`experience_connect_account_snapshots`：INSERT・UPDATE）を、公式の `apply-experience-db-migrations.mjs` で先に適用する。
2. Stripe のダッシュボード（プラットフォームは NIHO と共有）で、プラットフォームが損失を負うことの確認と同意をする。Connect の設定（Express の機能・Stripe から Express の利用者へのメール・ブランド）は niho-app にも効く。口座ごとの controller と capability は、API で口座ごとに指定する。
3. Experience 専用キーに、Accounts・Account Links の書込み（口座の作成と Link）と、Accounts の読取り・一覧（`accounts.retrieve`・`accounts.list`。作成から 23 時間後の照合）の権限を足す。Transfers と Transfer reversal の書込みは 3b。
4. Connect の webhook endpoint（`/api/experience/stripe/webhook`、connected account のイベントを受ける）の購読に `account.updated` を足す。署名鍵と endpoint は今のまま。
5. **stg の test mode で、`full` の service agreement のまま `capabilities.transfers` だけを要求して日本の口座を作れるか、`transfers` が `active` になるか、登録画面で何を集めるかを確かめる**（`card_payments` も要ると分かったら、要求に足し、その口座で決済を作らないことをサーバーで縛る）。あわせて、`settings.payouts.schedule`（月 1 回、毎月 1 日）を作成時に渡せること、`business_type` を渡さなくても登録画面で選べること、`account.updated` が Connect の endpoint に届くことを確かめる。
6. Connect の料金（口座ごとの月額・入金ごとの料金。日本の料金）を確かめる。NIHO の負担になる。
7. Stripe が Express の利用者へ送るメールと、NIHO の「受取口座に追加の情報が必要です」のメール（`EXPERIENCE_HOST_MAIL_ENABLED` が ON のとき、メール job が送る）が重ならないか、stg で確かめる。
8. **受入の手順：stg の test mode で、実際の `accounts.retrieve` の応答（作った直後と、登録を進めた各段階）を取り、`packages/experience-payments/test/payout-account.test.ts` の fixture と照合する。** 特に `controller`（`fees.payer` は Express で `application_express` で返ることがあり、コードは `application` と `application_express` の両方を受け入れる。`losses.payments`・`requirement_collection`・`stripe_dashboard.type` は SDK の型に同じ意味の別の値が無く、完全一致）、`default_currency`、`capabilities.transfers`、`requirements` を見る。作った直後が「入力の途中」になり、「この口座は使えません」にならないことを確かめてから ON にする。

## ホストの自分の Stripe アカウント（Standard、3c-1、#726）の前提

`EXPERIENCE_HOST_STANDARD_ONBOARDING_ENABLED` は既定 OFF。3c-2（独立 10% で売る）が入ったので、本番でも ON にできる（`stagingOnly` は外した）。**設定 `EXPERIENCE_HOST_INDEPENDENT_SALES_AGREEMENT_VERSION`（変数 `HOST_INDEPENDENT_SALES_AGREEMENT_VERSION`。独立 10% の同意の文言の版）が必須で、無いと deploy の検査と起動が拒む。** 文言（販売者はあなた・代金はあなたの Stripe で直接受け取る・料率 10%・損失はあなた・規約）を法務が確認してから、版を決めて ON にする。stg の test mode で、口座をつなぐ → 独立 10% を選ぶ → 受付を始める → 予約（Direct charge）、代理受領の商品の切り替えまでを確かめてから本番へ進む。

**flag が OFF でも効く変更**（混在の修正。すでに代理受領を使うホストのため、flag の裏に置かない）：(1) 受取口座の利用同意の取消が、今の版が代理受領の掲載を止めない、(2) `reserve(PAYOUT)` が有効な PAYOUT の行をそのまま返し、新しい行は「販売者プロフィールが無い、または代理受領の同意の履歴がある」ときに作る、(3) 設定 › 受取口座の Express の段と「Stripe で見る」の出し分け（販売者プロフィールがあるホストでも、PAYOUT の行か代理受領の履歴があれば Express の段）、(4) `agentSalesOffer` の `choosable:false`（販売者プロフィールがあるホストの、代理受領の商品）。migration `0098` と `0099` は、コードより先に適用する（0099 の `connect_account_id` 列を (3) が読む）。

OFF のときも、`stripe-login` は、販売者プロフィールが `DIRECT` の口座に結ばれているホストには Express のログインリンクを作らず、`https://dashboard.stripe.com/` を開く。設計は [host-payouts.md](host-payouts.md)「3c」。

1. **migration `0098` と `0099`、その runtime grants（`experience_host_seller_profiles` は INSERT と `updated_at` の UPDATE）を、コードより先に適用する（必須）。** 0099 の trigger は、移行の権限（表の持ち主）以外の INSERT を、`DIRECT` の有効な行に結んだものだけに限る（関数は `search_path` を固定し、参照を修飾してある）。結ばれた `DIRECT` の行の退役は、DB の trigger も拒む。適用のあとで、移行の権限で運営の script（`provision-host-seller.mjs` など）が今までどおり書けることを確かめる。
2. Experience 専用キーの権限は 3a のまま（Accounts・Account Links の書込み、Accounts の読取り・一覧）。
3. Connect の webhook の購読は `account.updated`（3a と同じ。`DIRECT` の口座のイベントも同じ endpoint に来る）。
4. **stg の test mode で次を確かめる**（確かめるまで本番に進まない）：
   - JP の口座を `controller`（`stripe_dashboard.type=full`・`losses.payments=stripe`・`fees.payer=account`・`requirement_collection=stripe`）の指定で作れるか。`capabilities` に `card_payments` と `transfers` を要求できるか、どちらも `active` になるか。
   - `default_currency` が JPY になるか。作った直後と登録を進めた各段階の `accounts.retrieve` の `controller` の応答の形（`fees.payer` は `account`、`losses.payments` は `stripe` で返るか）を取り、`packages/experience-payments/test/direct-account.test.ts` の fixture と照合する。
   - `details_submitted` のあとに、`account_onboarding` の Account Link をもう一度作れるか（`ACTION_REQUIRED` の「Stripe で入力する」）。
   - 補填の Transfer（platform から Standard の口座へ）が通るか（`transfers` が `active` なこと）。
   - `account.updated` が届き、`DIRECT` の行が読み直されて、メールが出ないこと。
   - 残高と入金の読み取り（売上の「Stripe で入金の明細を見る」は Express のログインリンクを作らず `https://dashboard.stripe.com/` を開く）。
5. 同意の文と版（`EXPERIENCE_PAYOUT_ACCOUNT_CONSENT_VERSION`）は受取口座の利用同意のものを使い回す。法務の確認は host-payouts.md の「本番で開く前の確認」。

## サポート 15% の代理受領（3b-1、#725）の前提

`EXPERIENCE_HOST_AGENT_SALES_ENABLED` は既定 OFF。**本番では、送金の flag（`EXPERIENCE_HOST_AGENT_PAYOUTS_ENABLED`、3b-2）も ON でないと、deploy の検査が ON を拒む**（表の `prodNeeds`）。stg は単独で ON にでき、stg の test mode で流れを確かめられる（その前に 0096 を適用する）。

1. **migration `0096` は、コードより先に適用する（必須。flag が OFF でも）。** 販売の読み取り（`loadSellable`・`sellableSlugs`・受付の検査・販売プランの版の列）は flag に関係なく `seller_party` と `provider_agent_sales_consents` を読むので、0096 より先にコードが出ると、全商品の予約と一覧が 500 になる。その runtime grants（`provider_agent_sales_consents`：INSERT と `revoked_at`・`revoked_by_host_account_id` の UPDATE だけ）も同時に。0096 は版の表に列と CHECK を足すだけで、既存の行は変わらない。
2. 20% の販売と同じく、プラットフォームの Webhook（`EXPERIENCE_STRIPE_PLATFORM_WEBHOOK_SECRET`）・口座（`EXPERIENCE_MANAGED_PLATFORM_ACCOUNT_ID`）・キーを使う。代理受領の Checkout は `payment_intent_data.transfer_group` を持つ（送金が決済を見つけるため）。
3. 代理受領の規約（版は `EXPERIENCE_HOST_AGENT_SALES_AGREEMENT_VERSION`）と受領者の正式名は、法務の確認（host-payouts.md「本番で開く前の確認」）のあとに設定する。
4. stg の test mode で、代理受領の予約を 1 件作り、Checkout の文言（販売者と受領者）・確認メール・返金が 20% の経路で通ることを確かめてから、3b-2 に進む。

## サポート 15% の送金（3b-2、#725）の前提

`EXPERIENCE_HOST_AGENT_PAYOUTS_ENABLED` は既定 OFF。

1. **migration `0097` と、その runtime grants（`experience_agent_payouts`・`experience_agent_payout_adjustments` は INSERT と UPDATE、`experience_agent_payout_offsets`・`experience_agent_payout_events` は INSERT だけ）を、コードより先に適用する（必須）。** 取消の route（ホストの取消・この回を中止）と、返金・異議申立て・ホストの運営停止の更新が、0097 の表と trigger を使うため、0097 が無いコードは動かない。0097 は表と trigger を足すだけで、既存の行は変わらない。
2. **本番キー（`EXPERIENCE_STRIPE_PLATFORM_SECRET_KEY`、制限つきキー）の権限**：Transfers と Transfer reversals の書き込み、PaymentIntents と Charges の読み取り、Accounts の読み取り（3a から）。キーを替えたら、stg の test mode で Transfer と reversal が通ることを確かめてから本番へ。
3. flag を ON にするのは、stg の test mode で次を確かめたあと：予定日前は送らない／受取口座が無いときは登録待ちとメール／送金が 1 件だけ作られる／返金が送金のあとに来たとき reversal か差し引きになる／事務局の操作。
4. **送金を止めたいとき（非常停止）は、`EXPERIENCE_HOST_AGENT_PAYOUTS_PAUSED=true`（変数 `HOST_AGENT_PAYOUTS_PAUSED`）を設定する。** 本番では販売の flag が送金の flag を要る（`prodNeeds`）ので、送金の flag だけを OFF にはできない。一時停止は ON/OFF の flag とは別で、ほかの flag を要さない。ON の間、job は台帳の再計算と、結果不明の transfer の照合（一覧を読むだけ）しか行わず、送金先も Charge も読まず、Transfer も reversal も作らない。ホストの売上と事務局の画面には「一時停止中」と出る。止めている間も、返金・異議申立ては台帳に反映される。外すと、止めていた分は予定どおり次の drain から送られる。
5. Stripe の仕様で stg に確かめるべき点は host-payouts.md「3b-2 の実装メモ」の最後。
