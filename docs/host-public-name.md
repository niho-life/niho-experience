# ホストの掲載名 (#682)

## 正本と権限

公開名の正本は `experience_provider_public_profiles.public_display_name` と `public_display_name_en`。登録時は `POST /host/api/registration` が Experience の `HostAccountIdentities.registerHostSelf` / `registerHostSelfForAccount` を通り、ホスト・オーナー・掲載名・本人の公開同意を同じ transaction で保存する。旧 NIHO provider profile API は使わない。

登録後の編集は `/host/settings` の掲載名欄から `GET` / `PUT /host/api/public-name` を使う。現在の Experience `OWNER` だけを許可し、HTTP 境界でセッションの `hst_` ID と選択中ホストの actor を照合し、Store でも active OWNER membership を再確認する。日本語名と英語名の保存には、旅行者向け公開への明示的な同意が必要。英語名を空にすると公開画面は日本語名を使う。

## 公開への影響

保存した掲載名は、そのホストの公開中の体験ページ・一覧のホスト名へ即時に反映される。既存の公開版、予約、開催枠、販売条件、法的な販売者名・販売者情報は書き換わらない。公開同意は `provider-public-profile-v1` と `consented_by_host_account_id` に記録する。

## 競合・失敗

編集はプロフィールの `version` を使う compare-and-swap で保存する。別画面が先に保存したときは 409 とし、画面は最新値を読み直してから保存する。保存後に応答が失われたときは同じ変更を自動で再送せず、再読込で結果を照合する。入力エラー、権限不足、利用不能もそれぞれ画面で区別する。

## 確認

- `host-self-registration-routes.test.ts` と `host-self-registration.integration.test.ts` は、初回登録でExperience DBへ掲載名と同意が保存されることを確認する。
- `host-public-name-http.test.ts` と `provider-public-names.integration.test.ts` は、編集の同一 origin・OWNER境界・入力検証・version競合・保存後の再読込を確認する。
