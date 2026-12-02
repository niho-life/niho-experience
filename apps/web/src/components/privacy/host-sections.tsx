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
      {host.leaving ? <>
        <p>
          {ja
            ? "登録の情報（NIHO アカウントとの結び付け、掲載名、連絡用メールアドレス、同意の記録）、販売者の情報、受取口座の同意、ホストとメンバーのプロフィールは、ホストを閉じるか、アカウントを消すまで、そのまま保存します。どちらも、ホストの画面の「やめたいとき」からできます。"
            : <>We keep your registration details (the link to your NIHO account, listing name, contact email address and record of agreement), seller information, payout consent and host and member profiles as they are until you close your host or delete your account. You can do either in the host screens, under <span lang="ja">「やめたいとき」</span> (if you want to stop).</>}
        </p>
        <PrivacyList>
          <li>
            {ja
              ? <><B>ホストを閉じると（オーナー）：</B>体験のページと予約の受付を止め、紹介文・写真・メンバーのプロフィール・街の人の掲載・ホストについての記事を公開から外します（紹介文と街の人の掲載は消し、写真は保存先からも消します。メンバーのプロフィールの名前と紹介は、その人がアカウントを消すときに消します）。メンバーと招待、Google カレンダーとの接続、ほかのホストにいない人の通知とプッシュの宛先も外し、受取口座の利用の同意は取り消します。販売者の表示の代表者・住所・電話・メールは、写しを残してから消します。閉じられるのは、これからの予約や精算などが片付いてからです。</>
              : <><B>When you close your host (owner):</B> we stop its experience pages and bookings, and take its introduction, photos, member profiles, people listings and articles about the host off the site (the introduction and listings are deleted, and photos are removed from storage too; a member’s profile name and introduction are deleted when that member deletes their account). Members and invitations, the Google Calendar connection and the mail and push destinations of people with no other host end too, and the payout-account consent is withdrawn. The representative, address, phone and email of the seller information are deleted after a copy is kept. A host can be closed once its upcoming bookings, payouts and the like are settled.</>}
          </li>
          <li>
            {ja
              ? <><B>アカウントを消すと：</B>NIHO アカウントとの結び付けを外し（NIHO の識別番号は、外した結び付けと監査の記録に残ります）、メールアドレス、ログイン、通知とプッシュの宛先、すべてのホストでのあなたのプロフィール（名前・紹介・写真）を消して、ほかのホストのメンバーから外れます。書いた記事は公開を止め、著者の欄を消します。オーナーのホストが残っているときは、先に閉じます。</>
              : <><B>When you delete your account:</B> we unlink your NIHO account (its identifier stays on the unlinked record and in our audit record), delete your email address, your sign-ins, your mail and push destinations and your profile in every host (name, introduction, photo), and you leave the other hosts you belong to. Articles you wrote stop being published and lose their author line. If you are still the owner of a host, you close it first.</>}
          </li>
          <li>
            {ja
              ? <><B>残すもの：</B>予約・売上・精算・返金の記録、掲載名、規約・販売条件・受取口座の同意の記録（取り消したものは、取り消しの印を付けて）、販売者の表示の写し、公開した版の記録は、お客様への対応と会計のために、少なくとも7年保存します。販売者の表示の写し、予約の記録の販売者名、記事の公開版、旅行者からあなたあてのメッセージの記録には、そのときの名前・連絡先が残ります。そのほかの記録は、名前や連絡先を付けずに ID だけで残ります（予約したお客様の情報は、上の旅行者の節のとおり消します）。閉じたあとに届いた返金や異議申立ては、NIHO が扱います。</>
              : <><B>What we keep:</B> records of bookings, sales, payouts and refunds, the listing name, the records of agreement to the terms, sales conditions and payout account (a withdrawn one marked as withdrawn), the copy of the seller information and the record of published versions are kept for at least 7 years, to answer guests and for our accounts. The copy of the seller information, the seller name on booking records, the published versions of articles and records of messages a traveller addressed to you keep the name and contact details they had then; everything else is kept by ID only, without your name or contact details (guests’ details are deleted as the traveller section above says). Refunds or disputes that arrive after a host is closed are handled by NIHO.</>}
          </li>
        </PrivacyList>
      </> : <p>
        {ja
          ? <>登録の情報（NIHO アカウントとの結び付け、掲載名、連絡用メールアドレス、同意の記録）、販売者の情報、受取口座の同意、ホストとメンバーのプロフィールを、自動で消す仕組みはありません。消したいときは、このページの最後の窓口（<ContactMail />）へご連絡ください。</>
          : <>There is no automatic deletion of your registration details (the link to your NIHO account, listing name, contact email address and record of agreement), seller information, payout consent or host and member profiles. To have something deleted, contact us at the address at the end of this page (<ContactMail />).</>}
      </p>}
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
          ? <>登録した情報についての質問、訂正・削除・開示のお願いは、このページの最後の窓口（<ContactMail />）へご連絡ください。ホストの画面の「NIHOに問い合わせ」からも連絡できます。{host.leaving ? "ホストを閉じることと、アカウントを消すことは、ホストの画面の「やめたいとき」から、ご自身でできます。画面に入れないときは、窓口へご連絡ください。" : ""}</>
          : <>To ask about the details you registered, or to ask us to correct, delete or disclose them, contact us at the address at the end of this page (<ContactMail />). You can also use <span lang="ja">「NIHOに問い合わせ」</span> (contact NIHO) in the host screens.{host.leaving ? <> You can close your host or delete your account yourself in the host screens, under <span lang="ja">「やめたいとき」</span>. If you can’t get into the host screens, contact us at the same address.</> : null}</>}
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
        {s.host?.leaving
          ? (ja
            ? <>公開した記事は、止めると見えなくなりますが、公開した版の記録は残ります。アカウントを消すと（ホストの画面の「やめたいとき」から）、あなたの記事は公開を止め、著者の名前・肩書き・紹介を消します。公開した版の記録は残ります。ほかのお願いは、このページの最後の窓口（<ContactMail />）へご連絡ください。</>
            : <>A published article you stop is no longer shown, but the record of the published version is kept. If you delete your account (in the host screens, under <span lang="ja">「やめたいとき」</span>), your articles stop being published and their author name, role and introduction are deleted; the record of the published versions is kept. For anything else, contact us at the address at the end of this page (<ContactMail />).</>)
          : (ja
            ? <>公開した記事は、止めると見えなくなりますが、公開した版の記録は残ります。書き手の記録を自動で消す仕組みはありません。お願いは、このページの最後の窓口（<ContactMail />）へご連絡ください。</>
            : <>A published article you stop is no longer shown, but the record of the published version is kept. There is no automatic deletion of a writer’s records; to ask for something, contact us at the address at the end of this page (<ContactMail />).</>)}
      </p>
    </>,
  };
}
