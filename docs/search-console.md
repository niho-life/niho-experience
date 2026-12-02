# 検索での見つかり方（Search Console、#950）

ホストの分析タブ（Epic [#944](https://github.com/niho-life/niho-experience/issues/944)）の「認知」と「流入経路」に出す、体験のページごとの検索での見つかり方。Google Search Console（GSC）の Search Analytics API から取り込む。画面は #946・#947 で作る。オーナーの決定（2026-12-02「その方針で進めて良いよ」）と方針は [#950 のコメント](https://github.com/niho-life/niho-experience/issues/950#issuecomment-7338988549)。

## 取り込むもの

- プロパティ：サイトの正規 origin の URL プレフィックス（本番 `https://travel.niho.life/`）。
- ページ：体験のページ（`/experiences/<slug>`・`/ja/experiences/<slug>`。末尾の `/` や `?…` も同じページ）。ほかのページは取らない。
- 数：日 × ページの表示・クリック・平均の掲載順位と、日 × ページ × 検索語の同じ数。国は取らない。サイト全体の日ごとの数から、GSC に数のある最後の日（データの新しさ）を知る。
- 体験への結び付け：一度でも公開したことのある体験の slug で結び付ける。根拠は、公開ページの読み取りと同じ公開版（`experience_product_publications`）で、商品の状態（予約の受付）ではない。ページだけを公開した体験（商品は下書きのまま）、受付や公開を止めた体験も、検索結果に残っていることがあるので取り込む。名前（slug）を変えた体験は、前の slug も同じ体験。まだ一度も公開していない体験は入れない。同じ slug の公開版を持つ体験が2つ以上あるときは、どちらの数か分からないので入れない（ほかのホストに数を見せない）。知らない slug（静的な見本など）は捨てる。
- 保存：体験 × ページの言語 × 日（`experience_search_daily`）と、体験 × 日 × 検索語（`experience_search_queries_daily`。言語は合わせる）。掲載順位は「表示で重みづけした和」で持ち、平均は和 ÷ 表示。取り込みの状態はプロパティごとに1行（`experience_search_ingestion`）。migration は `0114_search_console.sql`（追加だけ）。

## 毎日1回の取り込み

- Cloud Scheduler が `POST /internal/search-console/v1/run` を呼ぶ。OIDC の呼び手は Experience の job 用サービスアカウント（`experience-jobs@<project>`）、audience は正規 origin とこの固定のパスをつないだ完全な URL。ほかの呼び手は 401。
- 昨日まで10日分（UTC）を、毎回取り直す。GSC は2〜3日遅れて確定する（`dataState: final`）。その日々の行を消してから入れ直すので、同じ日を二重に数えない。
- 2年（730日）より古い日の行は、取り込みのたびに消す。
- 失敗しても、公開ページ・予約には影響しない（別の経路）。GSC が答えない（5xx・通信の失敗）ときは、状態を FAILED にして 503 を返す（Scheduler がまた呼ぶ）。それまでの日々は消さない。

## 認証（鍵なし）

- Search Console へは、この Cloud Run サービス自身の実行用アカウントとして読む（本番 `experience-runtime@niho-app-prd.iam.gserviceaccount.com`、stg `experience-runtime@niho-app-stg.iam.gserviceaccount.com`）。メタデータサーバーの access token（スコープ `https://www.googleapis.com/auth/webmasters.readonly`）を使い、鍵を Secret Manager に置かない。
- `niho-usual@niho-usual.iam.gserviceaccount.com`（別の GCP プロジェクト）は使わない。
- オーナーがアカウントを Search Console に足すまでは、GSC は 403 を返す。これを「まだつながっていません」（`NOT_CONNECTED`、理由 `PERMISSION`）として、job は成功（200）で終える。ログはその日に1回だけ、状態と最後に取り込めた日は残す。プロジェクトで Search Console API が有効でないときも同じ扱いで、理由は `API_DISABLED`。

## ホストの読み取り

- `loadHostSearchSummary(provider, { from, to, productId? })`（`apps/web/src/host/search-console-server.ts`）→ store の `SearchConsoleRepository.providerSummary`。
- 読めるのは、そのホストの OWNER とメンバーだけ（`provider_memberships`。体験の担当者 operator は読まない）。ほかのホストの体験の数は集めない。
- 返すもの：期間の表示・クリック・クリック率・平均順位（認知の「検索」）、体験ごとの同じ数、主な検索語（クリック、表示の多い順に最大10。流入経路の「検索エンジン」）、つながっているか（`CONNECTED`・`NOT_CONNECTED`・`FAILED`・`NEVER`）と、GSC に数のある最後の日（画面の「（2日前まで）」）。
- 少ない数は出さない：表示が30未満のうちは、クリック率と平均順位を null（データ不足）にする。検索語は、期間の表示が5以上のものだけ。

## 配備と設定

- flag：`EXPERIENCE_SEARCH_CONSOLE_JOB_ENABLED`（GitHub の変数は stg `STG_SEARCH_CONSOLE_JOB_ENABLED`、本番 `PROD_SEARCH_CONSOLE_JOB_ENABLED`）。DB が要る。audience と呼び手のサービスアカウントは、配備の表（`scripts/deploy/runtime-flags.mjs`）が決まった値で入れる。Cloud Run の画面で一時的に変えない。
- 順序：migration `0114` とその runtime の権限（`scripts/gcp/experience-db-grants.mjs`）→ プロジェクトで Search Console API を有効にする（`gcloud services enable searchconsole.googleapis.com --project niho-app-prd`）→ flag を true にして配備 → Cloud Scheduler の job を作る：

```
gcloud scheduler jobs create http experience-search-console-prd --project niho-app-prd --location asia-northeast1 \
  --schedule "30 5 * * *" --time-zone "Asia/Tokyo" --http-method POST \
  --uri "https://travel.niho.life/internal/search-console/v1/run" \
  --oidc-service-account-email "experience-jobs@niho-app-prd.iam.gserviceaccount.com" \
  --oidc-token-audience "https://travel.niho.life/internal/search-console/v1/run"
```

- 確かめ方：`gcloud scheduler jobs run experience-search-console-prd --project niho-app-prd --location asia-northeast1` のあと、ログに `search_console_not_connected`（アカウントを足す前）が1行、足したあとは 200 の `"status":"imported"`。
- stg は、stg のサイト（`travel-stg.niho.life`）が Search Console のプロパティでないあいだ、ずっと「まだつながっていません」になる（それでよい）。

## オーナーの作業（1回だけ、1分）

1. [Search Console](https://search.google.com/search-console) で `https://travel.niho.life/` のプロパティを開く。
2. 左の「設定」→「ユーザーと権限」→「ユーザーを追加」。
3. メールアドレスに `experience-runtime@niho-app-prd.iam.gserviceaccount.com`、権限は「制限付き」を選んで「追加」。

足すまでは、分析タブの検索の欄は「検索のデータはまだつながっていません」と出す（画面は #946・#947）。

## 分析タブでの出し方

- 流入経路の下の「検索での表示（Google）」の箱（`AnalyticsDiscoveryFacts`）。表示・クリック・クリック率・平均の掲載順位（表示 30 回未満は率と順位を出さない）と、主な検索語（上位10、表示とクリック。開いて見る）。ファクトだけで、判定・目安・色は付けない（#947「ファクトと意見を分ける」）。
- **自前の計測（#945）と関係なく出す**：Search Console の数は過去の分もあるので、分析タブが「まだ数えていません」（数え始める前）のときも、この箱だけは数を出す。期間と体験（`?experience=`）に合わせて `loadHostSearchSummary` を読む（`loadHostAnalyticsSearch`）。
- データの遅れを小さく添える：「〜11月30日まで」（`dataThrough`：GSC に数のある最後の日）。
- **隠さない**：取り込みが止まっている（`FAILED`）・つながりが切れた（`NOT_CONNECTED`）ときも、前に取り込んだ日があれば、その日までの数を「取り込みが止まっています（最後に取り込んだ日までの数です）」などと添えて出す。前に取り込んだ日が無ければ「検索のデータはまだつながっていません」。
- mock mode は合成の要約（今日の3日前まで）。`/host/auth/mock-login?mock=search-off` で、つながっていない画面を見られる。

## プライバシー

GSC の数は、Google が自社の検索について集計したもので、このサイトの閲覧者のブラウザーから集めたものではない。検索語は Google が集計し、少ないものを省いている。個人を特定する情報は扱わないので、プライバシーのページ（日英）は変えない。
