# 分析：数え方（#945、Epic #944）

ホストが「予約が少ないのは、認知・魅力・日程・金額のどれが足りないからか」を見られるように、NIHO Travel が旅行者の画面のできごとを**自分で**数える。この文書は数え方（1本目、#945）と、それを読む分析タブ（`/host/analytics`、2本目 #946。下の「[分析タブ](#分析タブ946)」）。ヒント・診断・日程の需要・エンゲージメントは #947。検索の表示とクリック（Google Search Console の取り込み）は [search-console.md](search-console.md)。

## 決まり（Epic #944）

- **cookie を使わない。IP アドレスを保存しない。人を特定しない。** URL のパス・検索語・referrer のホスト名・名前やメールは、送る形にも表にも入れる場所が無い（`lib/traveler-metrics/events.ts` の形、migration 0115 の列、テストで固定）。
- ブラウザーが「トラッキングしない」（DNT・GPC）なら、印も作らず送らない。受け口も、その送信は中身を読まずに捨てる。
- 人数は、**ブラウザーのタブの中だけで使う使い捨ての印**（sessionStorage の 16 桁の乱数、`niho.metrics.v`）で、**その日のうちに**数える。日をまたいでは同じ人と分からない。localStorage・cookie は使わない。
- 生のできごとは**最大2日**で日ごとの数にまとめて消し、**日ごとの数だけを2年**残す。
- ロボット（よく知られた UA と、UA の無いもの）は数えない。速すぎる送信（1つの送り元から1分に120件を越えた分）は捨てる。
- 旅行者の画面の動き・速さを変えない：送信は描画も操作も待たせず（メモリにためて 1.5 秒後にまとめて、ページを離れるときにも）、失敗しても何もしない。旅行者には何も見せない。日英・埋め込みは同じ部品。
- プライバシーのページ（日英）の「アクセスの計測」に、同じことを書いている（[privacy-notice.md](privacy-notice.md)）。

## できごと

| できごと | いつ | 区切り（`detail`） |
| --- | --- | --- |
| `view` | 体験の詳細を開いた（`TravelerMetricsView`） | — |
| `dates_open` | 日程（日にちと人数）を開いた（`SitePublicationDatePicker`） | — |
| `date_pick` | 体験のページで日付を選んだ。暦の空きのある日は `open`。開催の無い日も灰色のまま押せて、`none`（#965。押せるのは、開催を読んだ範囲の日だけ：応答の `generatedAt` の日本時間の日から `windowDays`（90）日。暦は「その日は開催がありません」と前後の開催日を3つまで出し、予約へは進めない）。押した近い日（日程の帯のボタン）が満席なら `full`、開催が無ければ `none`。満席・受付終了の日は押せない。一覧から持ってきた日（`?date=`）の自動の選択は数えない（一覧の側が `date_search` で数える） | `YYYY-MM-DD:open\|full\|none`、人数（`guests`。`none` には付けない：人数は日を選んでから選ぶので、初期値でしかない） |
| `checkout_start` | 予約入力がそろって、支払い（申込み）へ進んだ（`SitePublicationBooking`。ページと埋め込み） | — |
| `section` | 写真・説明・料金・レビューが画面に入った（節の3割、または画面の半分。各1回） | `photos`・`description`・`price`・`reviews` |
| `dwell` | ページを見ていた時間（見えている間だけ数える）が 10秒・30秒・1分・3分を越えた（各1回） | `10`・`30`・`60`・`180` |
| `impression` | 一覧・カテゴリ・トップ・記事・詳細の「ほかの体験」で、体験カードが半分以上見えた（カードごとに1回） | `list`・`category`・`top`・`article`・`related`（`host` は人のページにカードが付いたとき） |
| `card_click` | そのカードを押した | 同上 |
| `date_search` | 体験の一覧で日付を絞り込んだ（`?date=`、#965）：その日に鎌倉にいる人の需要。絞り込みにかけた体験（人数に合う、この画面で予約を受ける体験）ごとに、その日に人数に合う空きがある `open`・開催はあるが取れない `full`・開催が無い `none`。**一覧に出なかった体験も数える**（その日に開催が無いことが、ホストの知りたい需要）。開催が読めないとき・まだ読んでいない体験（カテゴリーを替えた直後）は数えない（`listDateSearches`）。日・人数・カテゴリーが1.5秒落ち着いてから送る。**体験と日ごとに、このタブで1回だけ**（`sendDateSearch`。送った日はこのタブの sessionStorage `niho.metrics.d.<slug>` に覚える。人数を替えても、一覧を開き直しても送り直さない：1つの送り元の1分の上限で、閲覧などのほかのできごとまで捨てられないように）。`date_pick` とは別のできごと：一覧で探しただけの人を、ファネルの「日付の選択」に入れない | `YYYY-MM-DD:open\|full\|none`、人数（選んでいれば。最初に送ったときの人数） |

カードは、置き場所の印（`data-metrics-place`）の中の、体験の詳細へのリンクを持つ `article`（記事の中の案内は `data-metrics-card`）を数える。カードの部品には手を入れていない。

## 流入（どこから来たか）

体験のページを開いたとき（`view`）に分類し、**このタブで体験ごとに覚える**（`niho.metrics.s.<slug>`）：そのあとの日程・支払いへは同じ流入で数える。手がかりの無い開き直し（直接）では覚えた流入のまま。順番（`classifySource`）：

1. 共有リンクの印 `?l=<6〜16字の英小文字と数字>` → `share_link`（印も数える）
2. utm（予約の流入と同じ許可リストの形）：`instagram`・`x`・`facebook`・`line`・`tiktok`・`other_social`・`search`、`utm_source=provider` は `utm_medium=embed` なら `partner`（ホストのサイトへの埋め込み）、ほかは `share_link`（ホストの予約リンク）、`utm_medium=partner|affiliate` は `partner`、ほかは `other`
3. 埋め込み（`/embed/*`）→ `partner`
4. この画面の中で前に開いていた NIHO Travel のページ（パスは送らない。分類だけ）：記事 → `niho_article`、人のページ → `niho_host`、それ以外（一覧・カテゴリ・トップ・ほかの体験）→ `niho_list`
5. `document.referrer` の**ホスト名だけ**：検索エンジン → `search`、Instagram・X（t.co）・Facebook・LINE・TikTok、YouTube・Threads・Pinterest・Reddit などは `other_social`、このサイト → `niho_list`、ほか → `other`
6. どれも無ければ `direct`

サイト全体の `Referrer-Policy: no-referrer` のため、このサイトのページから全体を読み直して移ったときは referrer が無い（`direct` になる）。ふつうの移動（Next のリンク）は 4 で分かる。

カードの表示とクリックは、置き場所から流入を決める（一覧・トップ・カテゴリ・ほかの体験 → `niho_list`、記事 → `niho_article`）。

## 受け口：`POST /api/public/metrics`

- 本文 `{ v: 印, events: [{ e, x: slug, lg: en|ja, s: 流入, l?: 共有リンクの印, d?: 区切り, g?: 人数 }] }`、8 KB・30件まで。形の違うできごとは、その1件だけ捨てる。`date_pick`・`date_search` の日付は日本時間の今日 −1日〜+400日だけ。
- このサイトのページからだけ（`fromThisSite`：Origin と Sec-Fetch-Site）。ブラウザーは `fetch` の `keepalive`・`referrerPolicy: "strict-origin"`（Origin は送り、Referer は origin だけ。ページの URL・`?l=`・utm を要求のログに残さない）・`credentials: "omit"` で送る（`sendBeacon` は、サイトの `no-referrer` のもとで Origin を `null` で送るため使わない）。
- **共有リンクの印は照らす**：印が、その体験の提供者の印で、体験が同じ（またはホストのページへの印）ときだけ残す。無い印・ほかの提供者の印は、印だけを落とす（2年残る日ごとの表を、外から増やさせない）。
- 答えは本文なしの 204（数えなかったときも）。off は 404、ほかのサイトは 403、大きすぎる 413、形の違う 400。DB に残せないときは 503（ログには種類だけ、中身は書かない）。
- 送り元の判定は、Cloudflare の `cf-connecting-ip` を、予約の `checkoutIpDigest` と同じく `cf-ray` があるときだけ、鍵つき（`EXPERIENCE_CHECKOUT_IP_HMAC_KEY`、目的の違う接頭辞）の digest にして、この処理のメモリの中だけで1分ごとに数える（1分に120件）。保存しない。digest が取れない送信（Cloudflare を通っていない）は、全員で1つの低い上限（1分に30件）。送る側が決める値（タブの印）では数えない。鍵が要るので、フラグの前提に予約（`EXPERIENCE_GUEST_BOOKING_ENABLED`）を入れた。
- 体験と共有リンクの印は、1回の送信につき1回でまとめて引く（`TravelerMetricsRepository.resolveTargets`：slug は `VISIBLE_PUBLICATIONS_CTE` の `slug = ANY($1)`、印は `traveler_share_links`）。知らない slug（NIHO の旧い体験・止めた体験）は数えない。引いたもの（知らない slug・無い印も）は処理のメモリに 10 分覚える（古い順に捨てる LRU、2000件）。
- **予約の接続を奪わない**：DB は予約と同じ pool（`max: 5`）なので、計測の読み書きは1つの処理で同時に2つまで。越えた送信は待たずに捨てる（数えない）。
- mock mode は受けて何も残さない（ブラウザーのテストは送信だけを見る）。

## 保存と集計（migration 0115）

`date_search`（#965）は migration 0118 で、できごとの名前の CHECK に足した（列は変えない）。集計は、ほかのできごとと同じ（区切りごとの行 `detail=<日付:空き具合>` と、まとめの行 `detail=''`）。**人数の合計（`guests`）は、人数を送ったできごとだけの合計**：人数の無いできごと（`date_pick` の `none`、人数を選ばない `date_search`）も回数（`events`）には入るので、`guests ÷ events` を平均の人数として読まない。分析タブがこの数を読むのは、分析タブの側の変更（#965 の時点では、日程の需要は `date_pick` の区切りの行だけを読む）。

| 表 | 中身 | runtime の権限 |
| --- | --- | --- |
| `traveler_metric_events` | 生のできごと：届いた日（日本時間）・提供者・体験・言語・流入・共有リンクの印・できごと・区切り・人数・印。最大2日 | INSERT・DELETE |
| `traveler_metric_daily` | 日ごとの数：日・提供者・体験・言語・流入・共有リンクの印・できごと・区切りごとに、人数（その日の中の印の数）・回数・人数の合計（`date_pick`）。**まとめの行も持つ**（下）。2年 | INSERT・UPDATE・DELETE |
| `traveler_share_links` | 共有リンクの印：提供者・体験（無ければホストのページ）・置き場所の名前・言語・印（推測しにくい短い乱数）。分析タブで OWNER が作り・消す（#946） | INSERT・DELETE |

**まとめの行**：人数は足し合わせられない（同じ人が2つの流入・2つの言語に入る）ので、同じ集計の文で（`GROUPING SETS`）まとめの行を作る。`'all'` は「すべて」。分析タブ（2本目）はこの行をそのまま読む。

| 読みたいもの | 行 |
| --- | --- |
| 体験・日・できごとの人数（まとめ・ファネル） | `locale='all'`・`source='all'`・`share_link=''`・`detail=''` |
| 流入ごと（共有リンクは印ごと） | `locale='all'`・`source=<流入>`・`share_link=<印>`・`detail=''` |
| 言語ごと | `locale=<言語>`・`source='all'`・`share_link=''`・`detail=''` |
| 区切りごと（節・時間・日付・置き場所） | `locale='all'`・`source='all'`・`share_link=''`・`detail=<区切り>` |
| いちばん細かい行 | `locale=<言語>`・`source=<流入>`・`share_link=<印>`・`detail=<区切り>` |

日をまたいだ人数は、日ごとの人数の和（同じ人が別の日にも来れば2と数える）。

集計は**メールの job（`/internal/experience-jobs/v1/drain`、毎分）の1段**（`travelerMetrics`、`TravelerMetricsRepository.aggregate`）。①集計し損ねて2日を越えた生の行を、到着の時刻（索引あり）で先に、別の文で消す。②日本時間で終わった日の（日・体験）を1回に50まで選び、1つずつ、1つの文で「数えて足して消す」（数えたものだけが消える。2つの集計が同時に走っても、消すときに行を取り合うので、同じ行を2回数えない）。残りは次の回。③2年を越えた日ごとの数を消す。今日の行は、その日のうちの人数を数えるために残す。同じ日の行があとから届いたときは足す（その分の人数は重なることがある）。ふだんは何もせずすぐ終わる。フラグが OFF でも、DB があれば動く（ON の間に入った生の行も2日以内に消える）。

## フラグ

`EXPERIENCE_TRAVELER_METRICS_ENABLED`（既定 OFF、repo variable `TRAVELER_METRICS_ENABLED`、前提は DB・`EXPERIENCE_GUEST_MAIL_ENABLED`・`EXPERIENCE_GUEST_BOOKING_ENABLED`）。migration 0115 を先に当てる。ON の間だけ、旅行者の画面が送り、受け口が受け、プライバシーのページに自前の計測の段落が出る。**本番で ON にした日から数え始める。**

## 予約の流入（予約の表は変えない）

- **共有リンクの印を予約に残す**：`?l=<印>` で来た人の予約は、印を utm と同じ形で予約の流入に残す（`utm_source=share`・`utm_medium=share_link`・`utm_content=<印>`、`lib/booking-attribution.ts`）。utm が付いていれば utm が先。DNT なら残さない（ほかの utm と同じ）。予約の表（`booking_guests.utm` の4つのキー）は変えない。
- **予約の流入を同じ分類で読む**：`bookingTrafficSource`（`lib/traveler-metrics/events.ts`）。共有リンクの印 → `share_link`（その印）、utm → その分類（ホストの予約リンク `provider/referral` は `share_link`、埋め込み `provider/embed` は `partner`）、販売経路 EMBED → `partner`、どれも無ければ `direct`。予約は「この画面の中の前のページ」や referrer を持たないので、`niho_list`・`search` などには分けられない（過去の予約も、この形で読める）。分析タブの画面（2本目）が使う。

## 分析タブ（#946）

`/host/analytics`。PC はヘッダーの「メッセージ」の右、スマホは「メニュー」から（‹ メニュー で戻る）。見られるのは OWNER とメンバー（COHOST・EDITOR・VIEWER）。体験の担当者（operator）は見ない。共有リンクを作る・消すのは OWNER だけ。

- **読むもの**（`HostAnalyticsRepository.read`、`packages/experience-store/src/host-analytics.ts`）：store が provider_memberships で確かめてから、そのホストの分だけ。
  - 日ごとの数のまとめの行（`locale='all'`・`detail=''`）の `view`・`dates_open`・`date_pick`・`checkout_start`：体験ごとのすべての流入（`source='all'`）と、流入ごと（共有リンクは印ごと）。前の期間は、すべての流入だけ。
  - 確定した予約（`status='CONFIRMED'`。あとで取り消した予約は含まない）を、**申込の日**（`created_at`、日本時間）で：閲覧と同じ日のファネルに入るように。承認制の予約も、承認された日ではなく申込の日に入る。流入は `booking_guests.utm`（キーは `utmSource` など）と販売経路を、`bookingTrafficSource` で読む。
  - 日ごとの数と予約は、そのホストの体験の id（`product_id = ANY(...)`）で絞る。体験を選んでいれば（このホストの体験なら）その体験だけ。
  - 共有リンクの一覧（新しい順、100本まで）と、数え始めた日（日ごとの数と、まだ集計していない生の行の、最も古い日。提供者によらない）。
- **期間**：昨日まで（日本時間）の 7日・30日（既定）・90日（`?period=`）。前の同じ長さの期間と比べる。体験は `?experience=<体験>`（すべての体験なら無し）。
- **まとめ**：閲覧・日程の確認・予約・予約率（予約 ÷ 閲覧）。数は `src/host/analytics.ts` が作る（純粋な関数。unit test あり）。
- **ファネル**：閲覧 → 日程の確認 → 日付の選択 → 支払いへ → 予約。前の段からの割合と、いちばん下がる段に「最大の離脱」（割合が2つ以上出るときだけ。色と字の両方）。
- **流入経路**：流入ごとの閲覧・日程・予約。共有リンクは置き場所の名前で1行ずつ。予約の数は、予約に経路が残るもの（共有リンク・SNS の utm・埋め込み）だけ（0 件も「0」）。一覧・検索・直接などから来た予約は経路が分からないので「—」と、表の下に件数（伏せた経路の予約があるときは、件数も出さない。下の「少ない数」）。
- **体験別**：すべての体験のときだけ。公開中か数のある体験の、閲覧・予約・予約率。押すとその体験だけの表示。
- **共有リンク**：作る（置き場所 1〜60字・体験・ページの言語）・コピー・QR（PNG で保存）・一覧（閲覧・予約）・消す。URL は `/experiences/<slug>?l=<印>`（日本語は `/ja/…`）。印は推測しにくい10字の英小文字と数字。作れるのは公開中のページがある体験だけ。ホストのページへのリンク（`product_id` が無い行）は、公開のホストのページができるまで作らない。消すと、配ったリンクや QR から来た人は共有リンクとして数えない（ページは開ける）。ただし受け口は引いた印を最大10分覚えている（LRU、上の「受け口」）ので、消したあと最大10分ほどは数えることがある（確認の小窓にも書いた）。数えた日ごとの数は残る。API は `POST /host/api/analytics/share-links?providerId=…` と `DELETE /host/api/analytics/share-links/<印>?providerId=…`（このサイトの画面からだけ、OWNER だけ。store も確かめる）。
- **少ない数**（Epic #944。2026-12-02 に監督の推奨で決定、オーナー了承）：
  - 体験ごと・期間ごとの合計（まとめ・ファネルの各段・体験別の閲覧・予約）は、まとめとして**正確な数**を出す（新しいホストほど数が小さく、伏せると何も分からない）。
  - 経路と組み合わせた数（流入経路の各行・共有リンクの一覧の閲覧と予約）は、1〜4 を「5未満」と書く（だれがどのリンクから来たかを、予約の一覧と照らせないように）。5人未満の流入は「少ない経路」にまとめ、その合計も5人未満なら出さない。
  - 伏せた経路の予約（「5未満」の行・少ない経路・出さない行）があるときは、「経路の分からない予約」の件数も出さない（まとめの予約から引き算で戻るため）。
  - 割合は、元の人数が 30 人未満なら「データ不足」。
- **数え始める前**：期間のどの日も数えていなければ、まとめ・ファネル・流入経路・体験別は「まだ数えていません」（0 と書かない）。途中から数えていれば、その日を書き、ファネルと予約率は数えている日の予約だけで割る。前の期間を全部数えていなければ比べない（前の期間が途中からなら「前：途中から数えています」と、その日を書く）。予約の数は予約の表から数えるので、いつでも出す。
- mock mode は合成データ（`src/host/mock/analytics.ts`。今日 2026-10-21、数え始め 2026-08-01）。共有リンクは処理のメモリにだけ置く。
- **配備の前に**：migration は無いが、runtime の権限が変わった（`traveler_share_links` に INSERT・DELETE、`scripts/gcp/experience-db-grants.mjs`）。stg・本番とも、配備の前に grants の reconcile を当てる（当てないと、共有リンクを作る・消すが権限エラーで失敗する。読み取りは今の権限で動く）。
- **1本目の表で足りないもの**（実装していない）：予約を、一覧・検索・直接などの流入に分けること（予約は referrer や「前のページ」を持たない。分けるには、予約のときに流入の分類を予約に残す必要がある）。
