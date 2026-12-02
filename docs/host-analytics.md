# 分析：数え方（#945、Epic #944）

ホストが「予約が少ないのは、認知・魅力・日程・金額のどれが足りないからか」を見られるように、NIHO Travel が旅行者の画面のできごとを**自分で**数える。この文書は数え方（1本目、#945）。画面（分析タブ `/host/analytics`）は #944 の2本目以降。

## 決まり（Epic #944）

- **cookie を使わない。IP アドレスを保存しない。人を特定しない。** URL のパス・検索語・referrer のホスト名・名前やメールは、送る形にも表にも入れる場所が無い（`lib/traveler-metrics/events.ts` の形、migration 0113 の列、テストで固定）。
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
| `date_pick` | 日付を選んだ。暦で押せるのは空きのある日だけなので `open`。一覧から持ってきた日（`?date=`）が満席なら `full`、開催が無ければ `none` | `YYYY-MM-DD:open\|full\|none`、人数（`guests`） |
| `checkout_start` | 予約入力がそろって、支払い（申込み）へ進んだ（`SitePublicationBooking`。ページと埋め込み） | — |
| `section` | 写真・説明・料金・レビューが画面に入った（節の3割、または画面の半分。各1回） | `photos`・`description`・`price`・`reviews` |
| `dwell` | ページを見ていた時間（見えている間だけ数える）が 10秒・30秒・1分・3分を越えた（各1回） | `10`・`30`・`60`・`180` |
| `impression` | 一覧・カテゴリ・トップ・記事・詳細の「ほかの体験」で、体験カードが半分以上見えた（カードごとに1回） | `list`・`category`・`top`・`article`・`related`（`host` は人のページにカードが付いたとき） |
| `card_click` | そのカードを押した | 同上 |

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

- 本文 `{ v: 印, events: [{ e, x: slug, lg: en|ja, s: 流入, l?: 共有リンクの印, d?: 区切り, g?: 人数 }] }`、8 KB・30件まで。形の違うできごとは、その1件だけ捨てる。
- このサイトのページからだけ（`fromThisSite`：Origin と Sec-Fetch-Site）。ブラウザーは `fetch` の `keepalive`・`referrerPolicy: "same-origin"`・`credentials: "omit"` で送る（`sendBeacon` は、サイトの `no-referrer` のもとで Origin を `null` で送るため使わない）。
- 答えは本文なしの 204（数えなかったときも）。off は 404、ほかのサイトは 403、大きすぎる 413、形の違う 400。DB に残せないときは 503（ログには種類だけ、中身は書かない）。
- 送り元の判定は、Cloudflare の `cf-connecting-ip` を鍵つき（`EXPERIENCE_CHECKOUT_IP_HMAC_KEY`、目的の違う接頭辞）の digest にして、この処理のメモリの中だけで1分ごとに数える。保存しない。IP が無ければタブの印で数える。
- 体験は、公開中の体験のページの slug から（`TravelerMetricsRepository.publicProductBySlug`、`VISIBLE_PUBLICATIONS_CTE`）。知らない slug（NIHO の旧い体験・止めた体験）は数えない。slug と体験の対応は処理のメモリに 10 分覚える。
- mock mode は受けて何も残さない（ブラウザーのテストは送信だけを見る）。

## 保存と集計（migration 0113）

| 表 | 中身 | runtime の権限 |
| --- | --- | --- |
| `traveler_metric_events` | 生のできごと：届いた日（日本時間）・提供者・体験・言語・流入・共有リンクの印・できごと・区切り・人数・印。最大2日 | INSERT・DELETE |
| `traveler_metric_daily` | 日ごとの数：日・提供者・体験・言語・流入・共有リンクの印・できごと・区切りごとに、人数（その日の中の印の数）・回数・人数の合計（`date_pick`）。2年 | INSERT・UPDATE・DELETE |
| `traveler_share_links` | 共有リンクの印：提供者・体験（無ければホストのページ）・置き場所の名前・言語・印（推測しにくい短い乱数）。作る画面は2本目 | SELECT だけ |

集計は**メールの job（`/internal/experience-jobs/v1/drain`、毎分）の1段**（`travelerMetrics`、`TravelerMetricsRepository.aggregate`）：日本時間で終わった日の生の行を、1つの文で日ごとの数に足して消す（数えたものだけが消える）。今日の行は、その日のうちの人数を数えるために残す。同じ日の行があとから届いたときは足す（その分の人数は重なることがある）。あわせて、集計し損ねた2日越えの生の行と、2年を越えた日ごとの数を消す。ふだんは何もせずすぐ終わり、重い仕事は日が変わった直後の1回だけ。フラグが OFF でも、DB があれば動く（ON の間に入った生の行も2日以内に消える）。

## フラグ

`EXPERIENCE_TRAVELER_METRICS_ENABLED`（既定 OFF、repo variable `TRAVELER_METRICS_ENABLED`、前提は DB と `EXPERIENCE_GUEST_MAIL_ENABLED`）。ON の間だけ、旅行者の画面が送り、受け口が受け、プライバシーのページに自前の計測の段落が出る。**本番で ON にした日から数え始める。**

## 予約の流入（予約の表は変えない）

- **共有リンクの印を予約に残す**：`?l=<印>` で来た人の予約は、印を utm と同じ形で予約の流入に残す（`utm_source=share`・`utm_medium=share_link`・`utm_content=<印>`、`lib/booking-attribution.ts`）。utm が付いていれば utm が先。DNT なら残さない（ほかの utm と同じ）。予約の表（`booking_guests.utm` の4つのキー）は変えない。
- **予約の流入を同じ分類で読む**：`bookingTrafficSource`（`lib/traveler-metrics/events.ts`）。共有リンクの印 → `share_link`（その印）、utm → その分類（ホストの予約リンク `provider/referral` は `share_link`、埋め込み `provider/embed` は `partner`）、販売経路 EMBED → `partner`、どれも無ければ `direct`。予約は「この画面の中の前のページ」や referrer を持たないので、`niho_list`・`search` などには分けられない（過去の予約も、この形で読める）。分析タブの画面（2本目）が使う。
