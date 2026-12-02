import { B, ContactMail, PrivacyList, SubHeading, type PrivacyHostSettings, type PrivacySection, type PrivacySettings } from "./parts";

/**
 * The host's and the writer's part of the privacy notice (#892; draft docs from #903). The host registration form, the host terms and
 * the NIHO sign-in all ask the person to agree to this page, so it says what is kept about them: the registration (ADR 0003, ADR 0004),
 * what the host publishes, the payout account, notifications, team invitations and the calendar, and who handles each. A feature is described
 * only while its setting is on (`PrivacyHostSettings`), like the traveler's part.
 *
 * There is no automatic deletion for the registration data and no withdrawal procedure in the code. The notice says so and names who to ask,
 * and states only the periods that are decided (sessions, email-confirmation requests, invitations, push destinations).
 */
export function hostSections(s: PrivacySettings): PrivacySection[] {
  const host = s.host;
  if (!host) return [];
  const sections: PrivacySection[] = [hostSection(s, host)];
  if (host.writers) sections.push(writerSection(s));
  return sections;
}

function hostSection(s: PrivacySettings, host: PrivacyHostSettings): PrivacySection {
  const ja = s.locale === "ja";
  return {
    id: "privacy-hosts",
    title: ja ? "ホストとして登録した方の情報" : "If you registered as a host",
    body: <>
      <SubHeading>{ja ? "集めるもの" : "What we keep"}</SubHeading>
      <PrivacyList>
        {host.registration ? <li>
          {ja
            ? <><B>登録のとき：</B>ホストの種別（個人／団体・お店）、掲載名（日本語・英語）、連絡用のメールアドレス、同意した規約の版と日時。</>
            : <><B>When you register:</B> your type (individual, or group or shop), your listing name (Japanese and English), your contact email address, and the version and time of the terms you agreed to.</>}
        </li> : null}
        <li>
          {ja
            ? <><B>NIHO アカウントでログインするとき：</B>NIHO アカウントの識別番号と、ログインした日時。</>
            : <><B>When you sign in with a NIHO account:</B> its identifier and the time you signed in.</>}
        </li>
        <li>
          {ja
            ? <><B>ログインしている間：</B>画面に出す名前と写真を NIHO から受け取り、ログインの記録に付けて持ちます。表示のためだけに使い、公開しません。</>
            : <><B>While you are signed in:</B> we receive the name and photo NIHO shows for you and keep them with your sign-in, for display only. They are never published.</>}
        </li>
        {host.registration ? <li>
          {ja
            ? <><B>登録のときだけ：</B>NIHO アカウントの名前とメールアドレスも受け取り、掲載名と連絡用メールアドレスの初めの値に使います。保存するのは、あなたが確定した値です。</>
            : <><B>At registration only:</B> we also receive the account’s name and email address, to fill in your listing name and contact address. We keep the values you confirm.</>}
        </li> : null}
        <li>
          {ja
            ? <><B>公開する情報：</B>ホストの紹介文、写真、メンバーのプロフィール（名前・肩書き・紹介・写真）。</>
            : <><B>What you choose to publish:</B> your host introduction, photo and member profiles (name, role, introduction and photo).</>}
        </li>
        <li>
          {ja
            ? <><B>独立販売を選んだとき：</B>販売者の名前、運営責任者、所在地、電話番号、メールアドレス（特定商取引法に基づく表記）。</>
            : <><B>If you sell independently:</B> the seller’s name, person in charge, address, phone number and email address (the seller information the Specified Commercial Transactions Act requires).</>}
        </li>
        <li>
          {ja
            ? <><B>受取口座：</B>口座の登録（本人確認と銀行口座の入力）は Stripe の画面で行い、こちらには口座番号を保存しません。保存するのは、Stripe のアカウントの番号、状態、同意した日時です。</>
            : <><B>Payout account:</B> you enter your identity and bank details on Stripe’s page, so we never keep a bank account number. We keep the Stripe account ID, its status and the time you agreed.</>}
        </li>
        {host.push ? <li>
          {ja
            ? <><B>通知：</B>通知のメールアドレス、通知の設定、プッシュ通知を受ける端末の情報（配信先の URL と鍵、端末の種類）。</>
            : <><B>Notifications:</B> your notification email address, your settings and, for push, the device’s delivery address and keys and its type.</>}
        </li> : null}
        {host.team ? <li>
          {ja
            ? <><B>メンバー：</B>招待したメールアドレス。受け取られたとき、取り消したとき、期限が来たときに消します。</>
            : <><B>Team:</B> the email address you invited. It is removed once the invitation is accepted, revoked or expired.</>}
        </li> : null}
        {host.calendar ? <li>
          {ja
            ? <><B>Google カレンダーをつなぐとき：</B>Google の許可（更新用のトークンは暗号化して保存）と、選んだカレンダーの空き時間。カレンダーに書くのは、体験名・時刻・人数だけで、お客様の名前や連絡先は書きません。</>
            : <><B>If you connect Google Calendar:</B> the Google permission (the refresh token is stored encrypted) and the busy times of the calendars you choose. Events we write hold only the experience title, time and party size, never a guest’s name or contact.</>}
        </li> : null}
      </PrivacyList>

      <SubHeading>{ja ? "だれが見るか" : "Who sees it"}</SubHeading>
      <PrivacyList>
        <li>
          {ja
            ? <><B>公開されるもの：</B>掲載名、ホストの紹介文、写真、メンバーのプロフィール、独立販売の販売者の情報。所在地・電話番号・メールアドレスは、体験のページの販売者情報に、書いたとおり載ります。</>
            : <><B>Published:</B> your listing name, host introduction, photo, member profiles and, for independent sales, the seller information. Address, phone number and email address appear as you wrote them on the experience’s seller information.</>}
        </li>
        <li>
          {ja
            ? <><B>NIHO の事務局：</B>ホストの一覧、登録の内容、連絡用のメールアドレスを見ます。</>
            : <><B>The NIHO office</B> sees the host list, your registration details and your contact email address.</>}
        </li>
        <li>
          {ja
            ? <><B>ホストのメンバー：</B>役割に応じて、ホストの画面を見ます。</>
            : <><B>Your team</B> sees the host screens according to their role.</>}
        </li>
      </PrivacyList>

      <SubHeading>{ja ? "渡す先" : "Who handles it"}</SubHeading>
      <PrivacyList>
        <li>
          {ja
            ? <><B>NIHO（NIHO アカウント）：</B>ログインの確認と、アカウントの状態の確認のために、NIHO アカウントの識別番号をやり取りします。</>
            : <><B>NIHO</B> (the NIHO account): we exchange the account’s identifier to check your sign-in and the account’s status.</>}
        </li>
        <li>
          {ja
            ? <><B>Stripe：</B>受取口座の登録と、お支払い・報酬の支払いのため。</>
            : <><B>Stripe:</B> to register your payout account and to take payments and pay out.</>}
        </li>
        <li>
          {ja
            ? <><B>Google：</B>{host.calendar ? "カレンダーをつなぐとき（Google カレンダー）、" : ""}写真などの保存・配信（Google Cloud）。</>
            : <><B>Google:</B> {host.calendar ? "Calendar, when you connect it; " : ""}Cloud storage and delivery of photos.</>}
        </li>
        {host.translation ? <li>
          {ja
            ? <><B>Anthropic：</B>ホストの紹介文やメンバーのプロフィールの日本語を英語の案にするとき、その文章を渡します。保存するかどうかは、あなたが確かめて決めます。</>
            : <><B>Anthropic:</B> the Japanese text of your introduction or a member profile, when you ask for a draft in English. You check the draft and decide whether to keep it.</>}
        </li> : null}
        <li>
          {ja
            ? <><B>メールの送信事業者：</B>連絡用メールアドレスの確認、予約・質問の知らせ{host.team ? "、招待のメール" : ""}を送るため。</>
            : <><B>Our email provider:</B> to confirm your contact address and to send booking and question notices{host.team ? " and invitations" : ""}.</>}
        </li>
        {host.push ? <li>
          {ja
            ? <><B>ブラウザーのプッシュ通知の配信事業者（FCM・Mozilla・Apple・Windows）：</B>プッシュ通知を受けるとき。</>
            : <><B>Browser push services</B> (FCM, Mozilla, Apple, Windows): when you receive push notifications.</>}
        </li> : null}
      </PrivacyList>

      <SubHeading>{ja ? "保存する期間" : "How long we keep it"}</SubHeading>
      <p>
        {ja
          ? <>登録の情報（NIHO アカウントとの結び付け、掲載名、連絡用メールアドレス、同意の記録）、販売者の情報、受取口座の同意、ホストとメンバーのプロフィールを、自動で消す仕組みは、まだありません。退会や削除の手続きも、まだ決まっていません。消したいときは、このページの最後の窓口（<ContactMail />）へご連絡ください。</>
          : <>There is no automatic deletion yet for your registration details (the link to your NIHO account, listing name, contact email address and record of agreement), seller information, payout consent or host and member profiles, and no withdrawal procedure yet. To have something deleted, contact us at the address at the end of this page (<ContactMail />).</>}
      </p>
      <p>
        {ja
          ? "公開した紹介文と写真は、ホストの画面からいつでも消せます（写真は外すと、保存先からも消えます）。次のものは決まっています。"
          : "You can remove a published introduction or photo yourself at any time in the host screens (a photo you take off is also removed from storage). These are fixed:"}
      </p>
      <PrivacyList>
        <li>{ja ? "ログインの記録は、使わなければ14日、最長30日で切れます。" : "A sign-in ends after 14 days without use, and after 30 days at most."}</li>
        <li>{ja ? "メールアドレスの確認の依頼は、使ったあと24時間で消えます。" : "An email-confirmation request is deleted 24 hours after it is used."}</li>
        {host.team ? <li>{ja ? "メンバーの招待のメールアドレスは、受け取り・取消・期限のあとに消えます。" : "An invited member’s email address is removed once the invitation is accepted, revoked or expired."}</li> : null}
        {host.push ? <li>{ja ? "プッシュ通知の宛先は、ログアウトしたときや、使えなくなったときに消えます。" : "A push destination is removed when you sign out or it stops working."}</li> : null}
      </PrivacyList>

      <SubHeading>{ja ? "お問い合わせ" : "Questions"}</SubHeading>
      <p>
        {ja
          ? <>登録した情報についての質問、訂正・削除・開示のお願いは、このページの最後の窓口（<ContactMail />）へご連絡ください。ホストの画面の「NIHOに問い合わせ」からも連絡できます。</>
          : <>To ask about the details you registered, or to ask us to correct, delete or disclose them, contact us at the address at the end of this page (<ContactMail />). You can also use <span lang="ja">「NIHOに問い合わせ」</span> (contact NIHO) in the host screens.</>}
      </p>
    </>,
  };
}

function writerSection(s: PrivacySettings): PrivacySection {
  const ja = s.locale === "ja";
  return {
    id: "privacy-writers",
    title: ja ? "記事を書く方の情報" : "If you write articles",
    body: <>
      <p>
        {ja
          ? "NIHO アカウントの識別番号でログインします。ログインの間だけ、画面に出す名前と写真を NIHO から受け取り、表示のためだけに使います。"
          : "You sign in with the identifier of your NIHO account. While you are signed in, we receive the name and photo NIHO shows for you, and use them for display only."}
      </p>
      <p>
        {ja
          ? "記事の末尾に出す「著者」の名前・肩書き・紹介は、あなたが入力したものが、記事のページに公開されます。"
          : "The author name, role and introduction at the end of an article are published on the article’s page exactly as you enter them."}
      </p>
      <p>
        {ja
          ? "ホストが記事の書き手を招待するとき、入力されたメールアドレスは NIHO に渡され、こちらでは保存しません。"
          : "When a host invites a writer, the email address they enter is passed to NIHO and is not kept here."}
      </p>
      <p>
        {ja
          ? <>公開した記事は、止めると見えなくなりますが、公開した版の記録は残ります。書き手の記録を自動で消す仕組みと、削除の手続きは、まだありません。お願いは、このページの最後の窓口（<ContactMail />）へご連絡ください。</>
          : <>A published article you stop is no longer shown, but the record of the published version is kept. There is no automatic deletion of a writer’s records and no deletion procedure yet; to ask for something, contact us at the address at the end of this page (<ContactMail />).</>}
      </p>
    </>,
  };
}
