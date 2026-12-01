# ホストの掲載名と種別 (#682・#692)

## 正本と権限

公開名の正本は `experience_provider_public_profiles.public_display_name`、`public_display_name_en`、`provider_kind`。登録時は `POST /host/api/registration` が Experience の `HostAccountIdentities.registerHostSelf` / `registerHostSelfForAccount` を通り、ホスト・オーナー・掲載名・本人の公開同意を同じ transaction で保存する。旧 NIHO provider profile API は使わない。

登録後は「設定」から `/host/profile` のプロフィールを開き、「ホスト」のタブで掲載名（日英）と種別を、押した項目だけのダイアログで編集する（#835）。ロゴと写真も同じ画面で編集できる。同意のチェックは置かず、「保存」を押すことを同意として、今と同じ `consentVersion` と `consentConfirmed: true` を送る。英語の名前は固有名詞なので自動では作らず、空なら日本語の名前を英語ページにも出す。公開プロフィールが未登録（`version: 0`）のときは種別が必須なので、名前のダイアログにも種別を出す。掲載名と種別の保存には `GET` / `PUT /host/api/public-name` を使う。現在の Experience `OWNER` だけを許可し、HTTP 境界でセッションの `hst_` ID と選択中ホストの actor を照合し、Store でも active OWNER membership を再確認する。掲載名と種別には、旅行者向け公開への明示的な同意が必要。スタッフと編集者はプロフィールで掲載名・種別・ロゴ・写真を閲覧できる。英語名を空にすると公開画面は日本語名を使う。

## 公開への影響

保存した掲載名と種別は、公開中の体験ページが次に読み込まれたときに反映される。既存の公開版、予約、開催枠、販売条件、法的な販売者名・販売者情報は書き換わらない。本人の同意は `consent_source=OWNER` と `consented_by_host_account_id` に記録する。事務局の代理登録は `consent_source=ADMIN` と `consented_by_admin_actor_id` を使う。

紹介文を設定していないオーナーのホームには、プロフィールの紹介文欄へのリンクを出す。体験ページには、掲載名・ロゴ・写真・紹介文が空欄でもホスト欄を表示する。セルフ登録時は日本語の掲載名と種別を入力する。

## 競合・失敗

公開プロフィールを登録していないホストには API が `version: 0` を返す。初回は種別を指定して新規作成し、以降はプロフィールの `version` で更新の競合を検出する。別画面が先に保存したときは 409 とし、画面は最新値を読み直してから保存する。保存後に応答が失われたときは同じ変更を自動で再送せず、再読込で結果を照合する。入力エラー、権限不足、利用不能もそれぞれ画面で区別する。

## 確認

- `host-self-registration-routes.test.ts` と `host-self-registration.integration.test.ts` は、初回登録でExperience DBへ掲載名と同意が保存されることを確認する。
- `host-public-name-http.test.ts` と `provider-public-names.integration.test.ts` は、編集の同一 origin・OWNER境界・入力検証・version競合・保存後の再読込を確認する。
