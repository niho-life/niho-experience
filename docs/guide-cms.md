# Guide CMS の非公開写真と関連体験

## 方針の変更（2026-11-07、#476）

オーナー判断で、記事は travel.niho.life の `/write` で書き、正本は Experience DB に戻す。editor.niho.life から Experience への公開は止める。体験の OWNER は NIHO のライター権限なしで書ける。OWNER 以外のライターは NIHO のライター権限と記事連携を使う。決定の全体は [ADR 0002 ガイド記事](adr/0002-guide-content.md)の「2026-11-07」を正とする。

Store の書込みは #477、`/write` の画面と入口は #478 で追加済み。#479 で公開元をExperience DBへ切り替える配備境界と旧静的記事の移行手順を確定した。#480 では旧Editor公開API・プレビュー・関連設定を撤去し、保存済みDBデータは保持する。#481 でNIHOの現在writer権限と記事連携をS2Sで接続し、非OWNER writerも本人作成の記事だけを扱える。

## Store の現行書込み境界（#477）

`GuideRepository` の提供者記事は、その提供者の **現在 active な OWNER** だけに許す。個人記事（subject `WRITER`）は作成した現在の `hst_` actorだけに固定し、各書込みでNIHOの現在writer権限を再確認する。作成者 ID と封印済み公開版の発行者 ID は履歴として固定し、subjectは変更しない。旧 writer grant、旧招待台帳、EDITOR/VIEWER は現在権限にも公開関連記事の権限にも使わない。本人 ID は `host_account_identities` の確認済み対応を使い、メールアドレスだけで履歴を統合しない。

下書きは空のタイトル・未完成の表紙・日本語メモを保存できる。公開時だけ言語の宣言（日本語 `ja` か英語 `en`。[記事の言語](#記事の言語2026-12-02927)）、タイトル、見出し・本文、カテゴリ、写真の Web 掲載確認を検査し、封印済み版を新規に作る。公開済み記事の下書きを更新しても表示中の版は変わらない。公開処理の同一 OWNER・同一 revision・同一公開範囲での直後の再送は同じ版を返す。運営停止 `OPS_STOPPED` は通常の停止と別状態で、監査付き運用手順による解除までは OWNER が公開できない。詳細は [Store README](../packages/experience-store/README.md) を参照。

## 記事の言語（2026-12-02、#927）

日本語でも英語でも書ける（オーナー決定 2026-12-02、Epic #924 の決定 D）。記事は `content.language`（`ja` か `en`）を持ち、日本語の記事は日本語サイトの「読みもの」（`/ja/guides`）、英語の記事は英語サイトの `/guides` に出る（[日本語サイトの読みもの](ja-guides.md)）。日本語と英語は別々の記事で、別々に公開・停止する。

- **書く画面で選ぶ**：題の上（モックの位置）の「日本語｜English」（`WriteLanguageSwitch`）。最初に公開するまで、いつでも替えられる。題・本文・写真の説明は変えず、カテゴリーの名・例文（題の入力欄の見本）・文字の案内（公開前チェックの言い方）がその言語になる。**公開したあとは替えられない**ので、切替は出さず、言語の名前（「日本語」「English」）だけを出す。一度でも公開した記事は、停止しても替えられない。対訳記事として組にしたあとも、下書きの状態にかかわらず言語は固定する（#928）。
- **サーバーでも守る**：store の `saveDraft` が、一度でも公開した記事（`guide_publications` の行がある）または対訳記事の言語を替える保存を断る。断りは `StoreConflictError` の `detail.reason = "GUIDE_LANGUAGE_LOCKED"`（理由のコード）で、`PATCH /write/api/guides/<id>` は `409 {"error":"conflict","reason":"GUIDE_LANGUAGE_LOCKED"}` を返す。公開後に言語が替わると、記事の URL が `/guides` と `/ja/guides` の間で動き、前の URL が 404 になるため。対訳にした記事は英語と日本語の組を保つため。記事 URL（`slug`）を初回公開後に替えられないのと同じ決めで、同じ保存の中で見る。同じ言語のままの保存は、公開後でも通る。画面は、別のタブが先に公開して競合したあとの「自分の入力を残す」で、言語も公開済みのものに合わせる（記事 URL と同じ。確認の文に「記事の言語」と出る）。
- **CLI も同じ**：`ops.mjs guide draft` は、`content.language` を替える変更を、一度でも公開した記事には送らず、`guide_language_locked`（終了コード 4）で止める。サーバーの断りも、「別の画面で変わった」ではなく、この理由で言う。
- **もう一方の言語の記事（#928、Epic #924 の決定 E・F、モック 7）**：切替の横に、まだ無い言語の「English ＋」（日本語の記事）／「日本語 ＋」（英語の記事）（`WriteLanguageBar`）。押すと小さな画面（`WriteCounterpartDialog`）で「〇〇から下書きを作る」（訳す。**英訳が使える設定（`translationAvailable`）のときだけ**）と「空から書く」。押すと、先にこの記事の入力を保存し（できなければ作らない）、`POST /write/api/guides/{id}/counterpart` へ送る。作っているあいだ（訳すは数十秒）は閉じられず、進んでいることと待つ理由を言う。作れたら、その下書きの書く画面を開く。失敗は、何が起きたか・何を作ったか（作っていない）・次に何をするか、の言葉で言う（`translation_unavailable`／`translation_unusable`／`translation_too_long`／`translation_refused`／`media_storage_unavailable`／`already_paired`／`slug_taken` など。`counterpart-words.ts`）。この記事の入力は何も変えない。**同じ種類の「作る」は、押し直しても同じ ID で送る**ので、結果が分からない失敗のあとも、二重に押しても1本（サーバーが作り終えた記事を返す、#931）。保存していない記事・保存できない状態では「＋」を出さない。
- **対ができたあと**：切替は「日本語｜English」の2つの記事を行き来する（それぞれの書く画面へ。未保存の入力があれば、今までと同じ確認）。それぞれの状態（下書き・公開中・停止中・運営により停止）を小さく添える。このとき言語は変えられない。訳した記事で、元がその後に直されていれば、1行「日本語が変わりました（○月○日）」（`pair.sourceChangedAtUtc`。日本時間）を出し、押すと元の記事を新しいタブで開く。訳し直しは作らない（上書きしない新しい操作として後の Issue）。
- **一覧**（`/write`）は、対を1つにまとめず、今のまま2行。言語の印の横に、対の相手の言語の小さな印（「対：English」）を添えるだけ。
- **公開の条件の文字の判定**は変えない（英語の記事は題と本文にラテン文字、日本語の記事は題と本文にかな・漢字）。「公開する記事は英語で書きます…」の常時の文は無い。足りないときだけ、公開を押したときに、足りない項目として言う。

## 新しい記事（2026-12-02、#927）

「新しい記事」は、言語・題を先に聞く画面（旧 `NewGuideForm`）を持たず、題も本文も空の書く画面（`/write/new`）へ進む。

- **下書きは、最初に書いたときに作る**。何も書かずに離れたら、下書きは残らない（言語だけを替えても作らない）。最初の入力から保存の待ち行列が走り、その最初の1回だけが `POST /write/api/guides`（作成）、以後は `PATCH`。写真の追加など、記事がサーバーにあることが先に要る操作は、まだ作っていなければ、その場で作る。作成の前は、プレビューを押せず、保存の状態も言わない。
- **二重に作らない**：記事の ID（UUID）は、画面を開いたときにブラウザーで1つ決め、作成の冪等キーにする（同じ ID・同じ内容は何度送っても1つ。サーバーが渡した値は使わない：戻るやキャッシュで同じ ID の画面が2つできるため）。連打（開くだけでは作らない）・通信の失敗のあとの押し直し（同じ ID を送る）・戻る（作ったあとは URL を `/write/<id>` に置き換えるので、空の画面へ戻らない）・再読込（作る前は何も無く、作ったあとは同じ記事が開く）・別タブ（別の画面は別の ID）で、同じ記事が2つにならない。答えが届く前に作成が済んでいて、入力が増えていたときは、作られた記事を読んで引き取り、続けて保存する。
- **はじめの言語**：この持ち主（ホスト、または自分の記事）が直前に書いた記事の言語。書いたことが無ければ日本語。
- **書く名義**（作成後は変えられない）：`/write/new?as=<writer か ホストの ID>`。名義が1つならそのまま。複数なら、一覧の「新しい記事」で1回選ぶ（`/write/new` だけで開いたときは、`?experience=` の体験を持つホスト、なければ直前に書いた記事の名義）。体験から来たとき（`?experience=`）は、同じホストの公開中の体験なら、関連する体験に入れておく。
- **URL（slug）**：題が決まる前に作るので、作成のときは、記事の ID から作る仮の語（`<日付>-<乱数>`。`draft-` は付けない。`createSlugFallback`）。これをそのまま公開すると `/guides/20261202-9a7b3c1d0000` になり、公開後は変えられないので、**書き手が「記事URL」を直していなければ、最初の公開のために公開を押したときに、題から付け直す**（`lib/write/guide-slug.ts`）：
  - 「直していない」は、記事の ID と仮の語が一致するか（`createSlugFallback` の値。旧フォームが付けた `draft-` つきも同じ）で見分ける。DB には何も足さない。日付は見ない（ブラウザーの時計の日で、作った日と違うことがあり、乱数の部分が ID から作られるため）。**書き手が自分で直した URL は、絶対に変えない。**
  - 題から作れる（ASCII の語が2つ以上、または8字以上）なら、その語（`a-slow-kamakura-morning`）。作れない（日本語の題など）なら、`draft-` を外した `<日付>-<乱数>`。
  - 付け直しは、公開を押した（確認の小窓が開く）ときに終わっている。公開の確認の小窓に「公開の URL」と「変える」を出す配置は #934 が担当し、付け直した URL が、公開を押す前に見える。付け直しは保存の待ち行列を通さず、1回だけ送る：題から作った URL が使われていたら（`409 reason: GUIDE_SLUG_TAKEN`）、末尾に記事の ID の先頭5字を付けて1回だけやり直し、それでも使われていたら、仮の URL のまま公開へ進ませず、理由を言って「記事URL」へ案内する。
  - 最初の公開のあいだだけ。公開したあと（停止したあとも）は、URL を変えない。

## 現在の経路（2026-11-08、#479）

記事は Experience の `/write` と現行 `GuideRepository` で作成・公開し、Experience DB の current sealed publication を旅行者向けSSRの正本にする。`/write` はホスト画面と同じ現行ログインを使い、毎操作で記事提供者の active OWNER membershipを確認する。旧writer grantや招待台帳、editor app-connect、静的モジュールを現在権限や公開のfallbackにしない。

非OWNER writerと記事連携の招待・同意・取消はNIHOが正本であり、#481のserver-to-server契約で接続する。writerの関連体験は、現在の承諾、招待者の現在active OWNER、現在公開中の商品を保存・公開時と公開読取の両方で確認する。権限照会障害、writer取消、OWNER変更、体験停止では関連表示を次要求から隠すが、封印済み記事本文は保持する。商品・予約・顧客・売上への権限は生まれない。

現在activeなカテゴリは`/write`で選ぶ。公開直前にも現在性を確認し、表示名・順序を公開snapshotへ固定する。停止済みカテゴリの過去記事は残す。カバー写真とリードは任意で、入力された値の長さ・画像形式・掲載許諾は検証する。

現行の契約・設定・段階配備はこの文書のStore境界とdatabase gateを正とする。旧grant/outboxは保存済みデータと過去実装の履歴であり、新規執筆・認可経路には使わない。

### 執筆画面（A案）

`/write` は分析タグを持たない専用レイアウトを保ち、上部ヘッダー（`HostHeader`）をホスト画面と共有する（#845。左のサイドバーと記事の並びは廃止）。自分の記事へは一覧の写真のカードから入り、編集画面では題の左の「‹ 記事」から一覧へ戻って移る。ホストのスマホ用下端タブは増やさず、メニューの「記事」から入り、`/write` のスマホは「‹ メニュー」の1行でホストの画面へ戻る。入口の表示は既存のOWNER判定に従い、非OWNER writerの認可は #481 まで広げない。

記事の入口（PC のヘッダーのメニュー・スマホのメニュー・`/write`）が出るかは、`lib/write/entry.ts` の判定1つで決める（#870）。`/write` が実際に受け付ける条件（http の接続では、公開サイトが同じ DB を読んでいること）を満たさないうちは、PC もスマホも入口を出さない。直接開いたときの「準備中」の文も同じ判定から出る。入口を出す役割はホストのオーナーだけ（`nihoWriterEnabled` は、ホストを持たない記事ライター向けの入口を決めるもので、オーナーの入口は左右しない）。

確認はブラウザの確認ではなく、ページの確認（`HostConfirmDialog`）にする。写真の掲載権利の取り消しは、どの写真か・カバーと本文のどこで使われているか（本文は数）・公開中かを出し、公開の停止も同じ作りにする。ボタンは結果の言葉で、既定のフォーカスは「やめる」。未保存のまま離れる確認だけは、ヘッダーの `onClickCapture` の契約（#845）のためブラウザの確認のまま残している。

別の画面で記事が先に更新されて競合したときは、自動保存を止め、入力を残したまま次の2つを選ばせる。「自分の入力を残す」は、最新の版を起点に保存の待ち行列を作り直し、このタブの入力で置き換える。「最新にする」は、このタブの入力を捨てて最新の記事で画面を入れ直す。どちらも先に、別の画面で保存された内容（題名・時刻）と、何が消えるかを確認で見せる。「題名と本文をコピー」の成功は、エラーではなく状態として知らせる。

一覧は状態（すべて・公開中・下書き・停止中）と題名・URLで絞り込み、書いた言語の小さな印（日本語・English）をカードに出す。「新しい記事」は題も本文も空の画面へ進み、最初の入力で下書きを作る（[新しい記事](#新しい記事2026-12-02927)）。キャンセルや画面のGETでは記事を作らない。

編集画面（オーナー決定 2026-12-02「この案で進めて」、#925。#500 の A 案と #870 の決定を、この指示として改める。基準モックは `idea/mock/write-airy-v1/`）は、上の1行（左「‹ 記事」／まん中「状態・保存」／右「プレビュー・主ボタン1つ・…」）、まん中（題・本文・本文の写真だけ、幅 704px）、右の列（カバー写真 → カテゴリー → 短い紹介 → 著者 → 関連する体験 → 記事の URL（最初の公開の前だけ））でできている。書くあいだは、ホストの画面の共通ヘッダーは出さない。題は1か所で、公開 URL の帯・公開前チェックの常時表示は無い。右の列は開閉せず、線と余白で分け、右だけで巻く。

言語切替（#927）は題の上に置く。初回公開までは切り替えられるが、一度でも公開した記事と対訳記事では切替を出さず言語名を表示する。

主ボタンは、下書き＝「公開する」（葉色）／公開中で変更なし＝「公開ページを見る」（枠線）／変更あり＝「変更を公開」（葉色）／停止中＝「もう一度公開する」。運営により停止・権限なしのときは、今までどおり押せない。「…」は、公開ページの URL をコピー・見せる範囲・公開を停止（赤）で、ほかの所を押す・Esc・項目を押す、のどれでも閉じる（`useDetailsMenu`、#922）。

公開前チェックは、公開を押したときに、足りないものだけを「あと2つで公開できます」と言う（`WritePublishDialog`）。押すとその欄へ行く。サーバーだけが知っている理由（#922 の `reason`）も同じ所に出す。そろっていれば、一覧に出る見え方（写真・カテゴリー・題）と見せる範囲（だれでも／URL を知っている人だけ）を見せて公開する。スマホはタブをやめ、上は「‹・状態・設定・…」、下の1行に主ボタン（本文の道具は本文の編集器から渡す）、設定は下から出る1枚（順番は右の列と同じ）。

本文の道具（#925 の2本目）は、いつも出ている帯をやめ、選んだ所に合わせて、小さな道具を1つだけ出す（`write-tools.ts` の `writeToolKind`）。空の行（いちばん外側の段落）では、行の左に「＋」（写真・見出し・小見出し・箇条書き・番号リスト・表・囲み・確認の印）。文字を選ぶと、その上に文字の道具（太字・斜体・リンク・見出し・小見出し・箇条書き・囲み・確認の印）。表の中では、表の道具だけ。写真を押すと、写真の上に入れ替える・説明・上へ・下へ・はずす。キーボードでは、Tab（本文の次に道具が並ぶ）か Ctrl/⌘ + / で道具へ行き、左右の矢印・Home・End で動き、Esc で本文へ戻る。日本語の変換中（確定前）は、出ている道具を変えない（出さない・消さない）。1列の画面では、「＋」と文字の道具を下の1行（＋・写真・太字・箇条書き・戻す）に置き、＋の一覧に斜体・リンク・確認の印も入れる。下の1行は、キーボードの上に持ち上がる（`visualViewport`）。

写真は、選ぶだけで使える（#926）。写真選び（`WritePhotoPicker`、`dialog` 要素）は、すでに上げた写真を小さな画像で並べ、押すとその写真が入る。新しい写真は、選ぶか、ここに置く（そのまま入る）。許諾・クレジット・権利の取り消しは、画面に出さない（サーバーが上げたときに記録する）。カバー写真（`WriteCoverPanel`、右の列の上）は、大きな写真に「入れ替える・はずす」と、任意の説明（空なら題を使う）。無いときは「写真を選ぶ」（押す・置く）。カバーの説明・クレジット・許諾は、公開の条件に入れない。権利の取り消し（`DELETE …/media/{assetId}`）は、運営の手順のために API に残している（画面からは呼ばない）。写真選びの画像は、いまは上げた画像そのものを小さく見せている（縮小画像のサーバー側の用意は、まだ）。

画面上のチェックは入力を助けるもので、公開可否の正本は既存のサーバー検証のまま。自動保存、公開前の保存完了待ち、競合時の停止、再ログイン、画像の掲載許諾と取消も既存の契約を維持する。画面の回帰検証は `test:e2e:write` としてCIでも実行する。


> 2026-11-08: #477でOWNER向け`GuideRepository`書込み、#478で`/write`画面とサイト内入口、#479でDB公開元を導入した。#480は旧`/editor`を410のまま維持しつつEditor向け公開・preview API、設定、CI経路を撤去する。保存済みDBデータは保持する。非OWNER writer連携は#481で扱う。

[#215](https://github.com/niho-life/niho-experience/issues/215) では英語記事に任意のカバー写真を1枚だけ設定し、[#216](https://github.com/niho-life/niho-experience/issues/216) で同じ非公開asset境界を本文写真へ拡張した。[#189](https://github.com/niho-life/niho-experience/issues/189) は公開SSRと公開画像配信を実装するが、`EXPERIENCE_GUIDE_PUBLIC_SOURCE=database` まで既存の静的表示を維持し、公開 media route は404のままにする。

## 写真は選ぶだけ（#926、オーナー決定 2026-12-02）

オーナー決定（2026-12-02）：「記事の写真は、書く本人が自分の責任で、使ってよい写真を選んで掲載する」。許諾・クレジットの入力、「記事から外す（権利は保持）」「掲載権利を取り消す」の操作は、画面から無くす（画面は #925）。公開の**条件**（許諾の記録・クレジットの値）は変えず、サーバーが自動の記録で満たす。

- **上げたら、それだけで使える**：`POST /write/api/guides/{id}/media` が、写真を READY にしたあと同じ中で、許諾の記録（`web_confirmed_at`＝その時刻、`web_confirmed_by_actor_id`＝写真を上げた人。運営の CLI なら運営の ID。**だれが・いつ、は必ず記録に残る**）とクレジットの値を入れる。クレジットは自動で、記事の著者の名前、無ければホストの名前、それも無ければ「NIHO Travel」。制御文字を空白にし、1〜300 字（DB の CHECK）に収める。この記録が失敗したら、upload 失敗と同じ後始末（置いたものを外し、`revokeMediaAsset`）が働く。
- **カバーの保存**：`PATCH /write/api/guides/{id}` のカバーは `{ assetId, alt }` だけでよい。`credit`・`webConfirmed` は、古い画面が送ってきても受けるが使わず、サーバーが上げた写真の記録から入れる。記録がまだ無い写真（この変更より前に上げたもの）は、保存する人の名前で、そこで自動の記録を作る。
- **古い画面・運営の CLI**：`PUT /write/api/guides/{id}/media/{assetId}`（許諾を送る）は残す。上げた時に記録済みで、別のクレジットで改めて送ってきたときは、断らず、最初の記録（だれが・いつ・クレジット）を返す。
- **写真の説明が空**：下書きは空のまま保存できる（形は変えない）。公開のときだけ、記事の題を使う（`guidePhotoAlt`、store の1か所。公開の行 `guide_publication_media.alt_text` は 1〜300 字）。
- **公開ページにクレジットを出さない**（日英とも）：カバーの下・本文の写真の下・プレビュー。本文の写真の説明文（caption）は残す。検索用の画像・JSON-LD・OG は変えない（DB 写真は OG・`Article.image` に出さないまま）。クレジットは記録としては残る（公開の行・写真の記録）。
- 画面から取り消す操作が無くなっても、`DELETE /write/api/guides/{id}/media/{assetId}`（`revokeMediaAsset`）と API は、運営の手順のために残す。

### 写真を急いで消したいとき
1. **本人**：本文からその写真を外す（カバーなら「カバーなし」にする）→「変更を公開」。公開中の記事からは、次の公開で消える。
2. **記事ごと止める**：「公開を停止」。
3. **運営**：写真の取り消し（`DELETE …/media/{assetId}`、運営の CLI）。権利取消は同じ transaction で下書きからも写真を外し、公開 read は直ちにその写真を返さない（取消直後の次の request で画像が消える）。object は保持期間が決まるまで物理削除しない。

## データと権利の境界

- `/write` はホストと同じExperienceログインを使い、JPEG/PNGをExperience経由でprivate bucketに保存する。ブラウザへ署名URL、bucket名、object key、GCS URL、原本は渡さない。
- server は入力を 10MB・16MP・各辺 12,000px までの単一画像に制限し、magic と decode 結果を検査する。orientation を適用し、長辺 2400px 以内の sRGB JPEG に再エンコードする。EXIF・ICCその他の metadata と原本は保存しない。
- HEIC は production Linux の対応を契約していないため非対応とし、JPEG/PNGへの変換を案内する。対応していない形式を黙って受け入れない。
- asset ID は UUID v4 の不透明IDで、article と creator に固定する。状態は `UPLOADING` → `READY` または `REVOKED`。認証済み画像 read も毎回ホストsession、現在OWNER、記事とassetのscope、`READY` を再検査し `private, no-store` で返す。
- draft が持つのは asset ID、英語 alt、公開クレジット、Web掲載確認だけ。SNS・OG利用の同意には使わない。公開クレジットと Web掲載確認は、書く人が入力せず、サーバーが上げた写真の記録から入れる（上の「写真は選ぶだけ」）。
- 公開時は記事行と asset を同じ transaction で lock し、revision、所有、article/creator scope、`READY`、Web掲載確認、非失効を再検査する。`guide_publication_media` に表示情報を snapshot してから publication を seal する。失敗時は記事 draft と旧公開版を維持する。
- 公開 read は snapshot に加えて現在の asset が `READY` の場合だけ cover metadata を返す。権利取消または公開停止後は返さない。publication snapshot 自体は監査用に変更しない。
- 掲載権利の取消は同じDB transactionで下書きからも写真を外し、revisionを更新する。通常の「記事から外す」は権利を取り消さない。公開済み・権利取消済みのobjectは保持期間が決まるまで物理削除しない。upload失敗後の未公開objectだけ削除を試み、削除に失敗した `REVOKED`・`ready_at IS NULL` assetは運用で再確認する。

## 配備ゲート

現行 `/write` とホストログインを候補revisionで受け入れる。bucket が未設定なら `DATABASE_GUIDE_PUBLICATIONS_ENABLED` の配備前検査で止め、実行中にstorageを読めない場合は公開画像routeを503とし、mock成功やローカル保存へfallbackしない。

database公開元を受け入れる候補 revision では、次を先に満たす。

1. 専用 GCS bucket を作り、Uniform bucket-level access を有効化し、Public access prevention を `enforced` にする。allUsers / allAuthenticatedUsers と object ACL は使わない。
2. Cloud Run runtime service account だけに、その bucket に限定した `roles/storage.objectUser`（object create/get/deleteに必要）を付与する。deployer、GitHub Actions、preview、ブラウザには付与しない。
3. bucket 名を server-only の `GUIDE_MEDIA_BUCKET` に設定する。値を `NEXT_PUBLIC_*`、HTML、ログ、エラー、GitHub変数の公開出力へ出さない。
4. `0009_guide_media.sql` を適用し、合成 JPEG/PNG の upload・private read・draft保存・公開・権利取消・404 public route を staging で確認する。実顧客写真を受入証跡に添付しない。

bucket の CORS や公開 CDN は設定しない。#189 で public SSR/画像配信を接続するときも、現在の権利を再検査する server route を先に設計し、draft object keyを公開URLへ転用しない。

## 公開SSRと画像配信（#189）

- http modeで `EXPERIENCE_GUIDE_PUBLIC_SOURCE=database` を明示したときだけDB publicationを公開元にする。公式配備では `DATABASE_GUIDE_PUBLICATIONS_ENABLED=true` がこの値と専用 `GUIDE_MEDIA_BUCKET` を同時に設定する。`EXPERIENCE_DATABASE_URL` またはbucketが無ければ配備前と起動時に失敗し、静的記事・mock・ローカル画像へfallbackしない。http/static の `PUBLISHED_GUIDES` は空で、mockだけが合成 `SAMPLE_GUIDES` を使う。
- 一覧は現在のsealed `PUBLIC` publicationだけ、詳細は`PUBLIC`または直URLを知る`UNLISTED`だけを読む。draft、`STOPPED`、過去publicationは公開しない。database modeでは静的記事をunionしない。
- `/api/public/guides/media/{assetId}` は匿名GETだけを持つ。現在`PUBLISHED`の記事のcurrent publicationにsnapshotされた、現在`READY`のassetだけをprivate bucketからJPEGとして返す。object key・bucket名・署名URLをレスポンスへ出さない。unknown、old publication、`REVOKED`は404、bucket/DB/read異常とbyte不一致は503とする。
- JPEG応答は `Cache-Control: no-store`、`X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer`、`X-Robots-Tag: noindex` とする。HTML・metadata・sitemapもrequestごとにDBを読み、ISR、Nextの永続cache、CDN HTML/media cacheを使わない。React `cache` は同一request内の重複読取だけに使う。
- coverと本文figureのURLはopaque asset IDのrouteだけ。Markdownの内部asset参照は現在READYのsnapshot placementと交差したものだけ解決し、取消直後の次requestで画像を消す。Web掲載確認をSNS/OG許諾へ拡張せず、DB写真はOG metadataと`Article.image`へ出さない。
- 記事→体験はpublication linkの現在権限、現在`PUBLISHED` productと現在slugを再評価し、さらに旅行者向け公開catalogと交差する。体験→記事も同じ現在有効linkを持つ`PUBLIC` publicationだけを使う。

## 非OWNER writerとの記事連携（#481）

記事連携の正本はNIHO。ホストのExperience画面は、現行 `hst_` sessionからserverだけでNIHO identityを解決し、current OWNERを確認してからNIHOのhost S2S provider APIへ招待・取消を中継する。writerはNIHOログイン後に `/write` の受信箱で承諾・辞退する。初回だけwriter認可成功後にメールなし `hst_` accountを原子的に作り、NIHO tokenは保存しない。writer-only sessionにはホスト機能を見せず、本人作成の `WRITER` 記事だけを扱う。旧`guide_writer_grants`と`guide_link_invitations`は履歴として残し、現在権限には使わない。

## database flagを開く前のゲート

1. `0067_guide_provider_ownership.sql` までの全migrationをファイル名順にstagingへ適用する。現行ホストログインで対象提供者の active OWNER を確認し、category、article、asset、publicationを実DBへ投入する。`kamakura-after-4-pm` は下記opsをまずdry-runし、同じtransactionで `guide_legacy_slug_reservations` を外して `UNLISTED` 初版を作る。実provider/OWNER ID・DB URL・object keyをGit、CI、公開ログへ残さない。
2. private bucketのUniform bucket-level access、Public access prevention、runtime SA限定IAM、`GUIDE_MEDIA_BUCKET`を確認する。bucket CORS、公開ACL、公開CDNは作らない。
3. stagingの現行ホストログインから active OWNER が新規保存・再訪・公開・公開後更新・通常停止を行えること、membership失効直後は読書きできないことを確認する。旧editor app-connectは受入条件にしない。
4. 実DBの `PUBLIC` / `UNLISTED` / draft / `STOPPED` を確認する。`UNLISTED` は直URLが200かつnoindexで、一覧・トップ・フッター・sitemap・関連記事から除外される。静的記事や合成sampleがhttpの一覧・直URL・トップ・sitemapへ混ざらないことを確認する。
5. 非公開bucketの実画像でcover/本文、再訪、公開更新、過去publication、写真権利取消直後の404を確認する。画像/storage障害は画像routeだけ503/no-store、DB障害はトップ・体験詳細・予約入口を維持して記事枠だけ隠し、`/guides` と詳細は再試行面、sitemapは失敗とする。どこにも静的fallbackしない。
6. Cloudflareは`/guides*`、公開media route、HTML、sitemapをbypassし、`CF-Cache-Status` がHITでないことを確認する。HTML/JSON/logにbucket/object keyや非公開入力を出さない。

`/write` で実書込みを始めた後は `static` へ戻さない。切戻しはデータを消さず、同じDB schemaとpublicationを読める既知のrevisionへトラフィックを戻す。`DATABASE_GUIDE_PUBLICATIONS_ENABLED` が未設定・不正なら配備前に失敗させる。

staging の公式 workflow は実行者がオーナーなら GitHub environment `host-staging-owner`、それ以外なら `host-staging` の `STG_*` 変数を読む。公開元を変える際は両 environment の `STG_DATABASE_GUIDE_PUBLICATIONS_ENABLED=true`、`STG_GUIDE_MEDIA_BUCKET=<専用private bucket>` をそれぞれ読戻す。候補 Cloud Run revision の `EXPERIENCE_GUIDE_PUBLIC_SOURCE=database` とbucket名に加え、候補URLで `UNLISTED` 記事が一覧・トップ・sitemapへ出ないことを確認してからpromoteする。

### `kamakura-after-4-pm` の非公開移行

trusted Studio の既存 `niho-experience` checkoutをcurrent directoryにし、既存 `niho-app` checkoutの公式bastion wrapperからだけ実行する。wrapperが子processへ渡すNIHO管理DB用`DATABASE_URL`はscript内で環境、localhost tunnel、管理DB名と管理userを照合し、資格情報を保持したまま同じinstanceのExperience DB名へ差し替える。URLや資格情報は出力しない。`EXPERIENCE_DATABASE_URL`を手入力・exportする経路は使わない。

先に公式migration runnerで`0067_guide_provider_ownership.sql`まで適用する。実provider/OWNER IDはechoしない`read`で受け、shell history、env file、Git、CI、公開ログへ置かない。下記の`GUIDE_TARGET_ENV`と`GUIDE_TARGET_PROJECT`は`stg` / `niho-app-stg`または`prd` / `niho-app-prd`の対応する組だけを使う。引数なしはcategory作成を含む全transactionをrollbackするdry-run、`--apply`はproject名の明示確認が一致した場合だけcommitする。出力は結果と関連体験件数だけでIDを出さない。

```sh
# trusted Studioの既存checkoutだけを使う。以下はstagingの組。productionでは両方をprdの組にする。
GUIDE_TARGET_ENV=stg
GUIDE_TARGET_PROJECT=niho-app-stg
NIHO_APP_CHECKOUT=/absolute/path/to/existing/niho-app

CONFIRM_EXPERIENCE_DB_MIGRATE="$GUIDE_TARGET_PROJECT" \
  "$NIHO_APP_CHECKOUT/scripts/dev/niho-db.sh" "$GUIDE_TARGET_ENV" --via-bastion -- \
  node scripts/gcp/apply-experience-db-migrations.mjs

printf 'Guide provider ID: ' >&2
IFS= read -r -s GUIDE_IMPORT_PROVIDER_ID
printf '\nGuide OWNER ID: ' >&2
IFS= read -r -s GUIDE_IMPORT_OWNER_ID
printf '\n' >&2
export GUIDE_IMPORT_PROVIDER_ID GUIDE_IMPORT_OWNER_ID
export GUIDE_IMPORT_CATEGORY_SLUG=evenings

# 1. dry-run: article、reservation、categoryの変更をすべてrollbackする
"$NIHO_APP_CHECKOUT/scripts/dev/niho-db.sh" "$GUIDE_TARGET_ENV" --via-bastion -- \
  node scripts/gcp/import-kamakura-after-4-pm-guide.mts

# 2. apply: wrapperが設定するNIHO_DB_ENVとこのproject確認が両方一致する必要がある
export CONFIRM_EXPERIENCE_GUIDE_IMPORT="$GUIDE_TARGET_PROJECT"
"$NIHO_APP_CHECKOUT/scripts/dev/niho-db.sh" "$GUIDE_TARGET_ENV" --via-bastion -- \
  node scripts/gcp/import-kamakura-after-4-pm-guide.mts --apply

# 3. 同じapplyを再実行し、上書きせずverifiedになることを確認する
"$NIHO_APP_CHECKOUT/scripts/dev/niho-db.sh" "$GUIDE_TARGET_ENV" --via-bastion -- \
  node scripts/gcp/import-kamakura-after-4-pm-guide.mts --apply

unset GUIDE_IMPORT_PROVIDER_ID GUIDE_IMPORT_OWNER_ID GUIDE_IMPORT_CATEGORY_SLUG
unset CONFIRM_EXPERIENCE_GUIDE_IMPORT GUIDE_TARGET_ENV GUIDE_TARGET_PROJECT NIHO_APP_CHECKOUT
```

これはカテゴリ管理の通常APIではなく、既存静的記事から初期公開データを一度だけ移す非公開ops transactionである。指定categoryが無い場合に自動作成できるのは`evenings`だけで、`Evenings` / `夕方・夜` / 表示順20 / active / revision 1としてarticleと同じtransactionに入れる。dry-runではcategoryも残らない。既存のactive `evenings`は更新せずそのままsnapshotに使い、inactiveまたは別slugの自動作成要求は変更前に拒否する。

scriptは元の静的モジュールからtitle、description、本文、author、2026-10-29の初回公開日、slug、checkedOnを取り、FAQを本文末尾へ変換する。現在公開中で同じ提供者に属する関連体験だけをsnapshotへ結ぶ。再実行は既存のimmutable初版を照合して `verified` を返し、差異があれば上書きしない。

## 本文写真（#216）

本文写真は `0010_guide_body_media.sql` 適用後に利用する。Markdown の新規写真形式は、行単独の `![English alt](niho-guide-asset:<uuid-v4>)` だけとする。本文が持つのは記事scopeの opaque asset ID、配置順、文脈依存の英語altだけで、object key・署名URL・公開クレジット・許諾記録は持たない。外部URL、`/sample/`、raw HTML、未知・別記事・`UPLOADING`・`REVOKED` assetは、storeを直接呼んでも保存・公開できない。1記事の配置は10か所以内で、同じassetを複数位置に置ける。

editor は TipTap の atom `guideFigure` をカーソル位置へ置く。popover から記事専用写真をuploadまたは既存の `READY` assetから選び、英語altを設定する（公開クレジット・Web掲載確認は、2026-12-02 以降は入力せず、サーバーが上げた写真の記録に入れる。#926）。画像は認証済み `private, no-store` routeだけで表示し、ブラウザへobject keyを返さない。既存の外部URL写真はネットから取得せず、原文を持つ unresolved node として表示する。明示的に内部assetへ差し替えるまで保存・公開を拒否し、失敗時も原文を画面内に保持する。

本文は、いつでも編集できる（オーナー指示 2026-12-02、[#923](https://github.com/niho-life/niho-experience/issues/923)）。「読み取り専用」は無い。editor は、公開ページと store が読む形（`parseGuideMarkdown`）を正として、見出し・段落・箇条書き・写真に加え、**表**（`| … |`。見出しの行・区切りの行・本文の行、列揃えは区切りの行で保つ）・**囲み**（`:::note`。中は段落と箇条書きだけ）・**確認の印**（`[CONFIRM: …]`。公開の前に外す）・**太字と斜体の重ね**を、そのまま編集する。
- 本文を開くとき、書き戻した Markdown を同じ読み方で読み直し、意味（文字・太字・斜体・リンク・確認の印・表・囲み・写真）が変わるなら、開かずに「何行目の何が読めないか」と問い合わせの入口を出す。本文は変えない。
- 開いて何も変えなければ、保存も「変更あり」も起きない。書き戻した形が開いたときの形と同じなら、保存済みの本文のまま扱う（書き方の違いだけで版を進めない）。
- 表の操作（行・列を足す・消す、表を消す）は、store の決まり（見出しの行・区切りの行が2行め・各行の列の数が同じ・先頭の列は空にしない）を保存で断られる前に守り、足りないところを言葉で出す。
- 段落の中の改行は、保存形式が持たない（行は空白ひとつでつながる）ので、Shift+Enter は Enter と同じく段落を分ける。写真に付く説明は alt だけで、説明文（caption）は旧形式の写真にだけある（記事専用の写真の行は caption を読めない）。本文の写真の説明は任意（オーナー決定 2026-12-02）。保存する形（`![説明](niho-guide-asset:…)`）は空の説明を store も公開ページの読み取りも受け付けないので、Markdown にするときは、説明が空の写真に記事の題（題が無ければ「写真」／「Photo」）を入れ、開くときは、説明が題と同じ写真を「空」として見せる（同じ文字に戻るので何も失わない。題を直すと、説明が空の写真はその題になる）。
- 旧形式（URL）の写真は、開けて、残せて、入れ替え・外すができる。store は、この写真がある下書きの保存を断るので、残っているあいだは、保存できない理由を本文の下に出す。
- 画像の貼り付け・ドラッグ（複数枚も）は、記事専用の写真として上げて、説明なしで本文へ入れる（JPEG / PNG・10MB 以下・1つの記事に10枚まで。断る画像は理由を言う）。公開クレジットや掲載許諾を、貼り付けのときに尋ねることはない（写真の許諾の扱いは #926 の決定に従う）。

公開transactionは article をlockしてから参照assetをUUID順にlockし、記事・作成者scope、`READY`、初回確認時に固定された公開クレジットとWeb掲載確認、非失効を再検査する。`guide_publication_media` は coverを `slot=0 / placement=COVER`、本文を `slot=1..10 / placement=FIGURE` として、alt・credit・順序をimmutable snapshotへ保存する。公開read modelはsnapshotと現在も `READY` の本文写真metadataだけを返す。#189のrouteは上記database flagのときだけ公開HTMLへ接続し、flag offでは404を維持する。

本文写真の設定から「掲載権利を取り消す」を実行できる。権利取消ではobjectを物理削除せず、publication snapshotとMarkdownも監査・差替えのため残す。本文参照があればarticle revisionを進め、公開readからは直ちに非表示にする。以後の保存・再公開は差替えまで拒否する。通常の「記事から外す」はMarkdownから配置を削除するだけで、assetの権利取消ではない。coverの既存draft・snapshot・取消契約は維持する。

## 関連体験（#223）

`0011_guide_draft_product_links.sql` は、記事ごとに最大3件の `(provider_id, product_id)` と表示順だけを下書きとして保持する。個人名・メール・招待情報は複製しない。記事本文と関連体験は同じ `guide_articles.revision` を楽観ロックに使い、下書き保存transactionで記事更新と選択行の全置換を行う。PATCHで選択を省略した既存クライアントは現在値を維持する。

新しく選ぶ体験は現在 `PUBLISHED` で、保存actorが現在のOWNER/EDITOR、または有効なwriter grant・受諾済み招待・link membershipをすべて持つ場合だけ追加できる。提供者主体の記事はその提供者の商品に限定する。権限失効後も既存選択は下書きから失われず、並べ替え・削除はできるが、新規追加として権限を迂回できない。候補APIは先に記事所有と現在のsubject authorityを確認し、記事のsubjectから導いた範囲だけを `private, no-store` で返す。

公開commandは関連体験を入力に取らず、lockした記事の保存済み選択を読む。現在の商品状態・subject制約・membership・招待・writer grantを再検査し、すべて有効な場合だけ既存のimmutable publication linkへactor・permission basis・表示順をsnapshotしてpublicationをsealする。公開readはこの表示順を使い、旧公開版の順序未記録行は従来のprovider/product順で読む。0件は有効で、1件でも失効していれば旧公開版を切り替えない。preflightも失効を「関連する体験」設定から外す問題として返すが、競合を防ぐ根拠は公開transaction内の再検査とする。

## NIHO Adminからのgrant/category管理（#224）

Experienceは、受諾済みwriter grantとGuide categoryの正本・監査だけを持つ。NIHOはverified email、本人性、招待と受諾、通知配送、outboxを持ち、招待のemail・氏名・本文・tokenをExperienceのDB、API response、logへ送らない。相関用`sourceInvitationId`はNIHOの招待内容の複製ではない。`0005`で作成済みのgrantは`0012_guide_admin.sql`適用時に`sourceVersion=0`となり、より新しいcommandが来るまで従来どおり有効である。既存categoryは`revision=1`から始まる。

内部契約は`/internal/guide-admin/v1`、HTTP mode限定、`GUIDE_ADMIN_API_ENABLED=false`が既定である。有効化には`GUIDE_ADMIN_AUDIENCE`、許可する1つの`GUIDE_ADMIN_SERVICE_ACCOUNT_EMAIL`、`EXPERIENCE_DATABASE_URL`をすべて必要とする。audienceはCloud Runのservice URLか明示設定したcustom audienceを使う（custom domainそのものは既定のaudienceにしない）。`Authorization: Bearer <Google service account ID token>`のGoogle署名・issuer・期限、設定audienceとの完全一致、verified email claimと許可emailとの完全一致をserverで検査する。Firebase user token、通常の`/admin` cookie、`/editor` session、`/host` sessionは認証材料にしない。flag offは認証・DBより先に404、identity不正は401、署名鍵取得等の検証停止とDB停止は503とし、対象の存在を未認証callerへ示さない。tokenはrequest memoryだけに置き、log・browser・receiptへ出さない。全responseは`private, no-store`かつ`noindex`である。

### Writer grant

- `GET /internal/guide-admin/v1/writers/{nihoUserId}`は`{writer:{nihoUserId,active,sourceVersion,sourceInvitationId?}}`で1つの安定NIHO user IDの現在状態を返す。未作成は`active=false, sourceVersion=0`として扱う。
- `PUT /internal/guide-admin/v1/writers/{nihoUserId}`のJSONは正確に`{active:boolean,sourceVersion:positive safe integer,sourceInvitationId:UUIDv4}`、headerは`Idempotency-Key: UUIDv4`と`X-NIHO-Admin-Actor-Id: <stable NIHO user ID>`である。NIHOは招待受諾後だけ送る。
- userごとの`sourceVersion`は単調増加とする。保存済みversionより小さいcommandは409。同じversionでdesired stateとinvitation IDが同一なら副作用なしで成功し、異なれば409となる。したがって遅延したactivationは新しいrevokeを戻せない。

### Category

- `GET /internal/guide-admin/v1/categories`は`{categories:[{slug,labelEn,labelJa,displayOrder,active,revision}]}`でinactiveを含む全categoryとrevisionを返す。PUT成功は更新後の`{writer}`または`{category}`を返す。競合は409と`{error:"conflict",reason}`を返す。
- `PUT /internal/guide-admin/v1/categories/{slug}`のJSONは正確に`{labelEn,labelJa,displayOrder,active,expectedRevision}`、headerはwriter PUTと同じである。slugは1〜80文字のlowercase英数字と単一hyphenで不変、labelは空白だけを不可として各120文字以内、orderは`0..1000000`の整数とする。
- `expectedRevision=0`は未作成slugだけをrevision 1で作成する。正の値は現在revisionとの一致時だけ更新し、revisionを1進める。DELETEは設けない。editorのcategory候補は従来どおりactiveだけ、publicationはcategory label/order snapshotを保持するため、category変更やinactive化で公開済み版を書き換えない。

### IdempotencyとNIHO callerの責務

全PUTはroute、actor、target、意味上のbodyをcanonical JSONにしてSHA-256 hashを計算する。Store transactionは最初にidempotency key、次に対象をlockし、mutationまたはversion/revision conflictの結果と同じtransactionでimmutable receiptをcommitする。receiptはkey、hash、actor/target ID、action、result、timestampだけのappend-only auditである。同じkeyと同じpayloadのretryは保存済み結果を返し、別payloadなら409となる。別keyの同一targetもserializeするため、grant versionとcategory revisionを並行commandで迂回できない。

NIHO callerは次を守る。

1. commandごとに現在のplatform ADMINを検査し、その安定NIHO user IDをactor headerへ設定する。
2. verified identityと招待受諾をNIHO側で確認し、writerごとに永続的で単調増加する`sourceVersion`を割り当てる。
3. outbox retryでは同じidempotency keyと同じpayloadを維持し、送信ごとに短命なservice account ID tokenだけを新しく発行する。
4. ExperienceのACKを受けるまで管理UIを成功表示にしない。timeout後の同一command replayは安全である。

NIHO側のADMIN UI、招待、outboxはこのリポジトリでは実装しない。

## 旧Editor経路の撤去（#480）

Experienceはeditor.niho.lifeの公開APIを読まず、Editor向けpreview token、候補・関連記事check API、専用配備flagやorigin設定も持たない。旧 `/editor/*` は410を返す。過去の設計・移行経緯は [ADR 0002](adr/0002-guide-content.md) と [記事authority履歴](editor-article-authority.md) に残す。現行記事の執筆・公開は `/write` とExperience DBで行い、その画面は `test:e2e:write` で確認する。
