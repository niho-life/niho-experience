import Link from "next/link";
import { AnalyticsPrivacyControl } from "../AnalyticsPrivacyControl";
import { B, ContactMail, joinItems, PRIVACY_LINK, PrivacyList, type PrivacySection, type PrivacySettings } from "./parts";

/**
 * The traveler's part of the privacy notice (#285, owner decision 2026-10-31; the Japanese text #892): bookings made on this site, questions
 * asked here, bookings that came through a partner site (#194), and what a visitor meets on the way. It says what the code does and
 * nothing more (docs/guest-booking.md, docs/guest-questions.md, docs/group-inquiry.md, docs/guest-reviews.md). Each section is one block: the
 * English and the Japanese are written for their readers, so a sentence here is not a translation of the other.
 */
export function travelerSections(s: PrivacySettings): PrivacySection[] {
  const ja = s.locale === "ja";
  const t = <T,>(en: T, jp: T): T => (ja ? jp : en);

  const keep: PrivacySection = {
    id: "privacy-keep",
    title: t("What we keep", "集めるもの"),
    body: <>
      <p>
        {ja ? <>
          <B>予約するとき：</B>お名前、メールアドレス、電話番号（入力したときだけ）、ホストへのメモ、申込時の質問への答え、予約の内容（日にち・人数・金額）、表示していた言語、同意した規約の版、ホストとのメッセージ。
        </> : <>
          <B>When you book:</B> your name, your email address, your phone number if you give one, your note to the host, your answers to the booking
          questions, the booking itself (date, party size and amount), the language the page was shown in, the version of the terms you agreed to, and your
          messages with the host.
        </>}
      </p>
      <p>
        {ja
          ? "リンクに広告などの目印（utm_source・utm_medium・utm_campaign・utm_content）が付いていたときは、それも保存します。ブラウザーの「トラッキングしない」設定がオンのときは、保存しません。ホストのサイトに置かれた予約フォームから予約したときは、そのサイトのアドレス（見ていたページのアドレスではありません）を保存します。"
          : "If the link you came from carried campaign tags (utm_source, utm_medium, utm_campaign and utm_content), we keep those too, unless your browser sends a Do Not Track signal. If you booked from a booking form on a host’s own website, we keep that website’s address (not the page you were on)."}
      </p>
      <p>
        {ja
          ? <><B>ホストに質問するとき：</B>お名前、メールアドレス、質問の種類（子ども・食事・行き方・言葉・そのほか）、メッセージ、書いた言語。</>
          : <><B>When you ask a host a question before booking:</B> your name, your email address, the kind of question (children, food, getting there, language or other), your message and the language it is written in.</>}
      </p>
      {s.people ? <p>
        {ja
          ? <><B>このサイトで紹介している人にメッセージを送るとき：</B>お名前、メールアドレス、メッセージ。</>
          : <><B>When you write to a person introduced on this site:</B> your name, your email address and your message.</>}
      </p> : null}
    </>,
  };

  const partners: PrivacySection = {
    id: "privacy-partners",
    title: t("If you booked through a partner site", "パートナーサイトから予約したとき"),
    body: <>
      <p>
        {ja
          ? "一部のパートナーサイトは、予約の情報を私たちに送ります。そのサイトから、お名前、人数、メールアドレス、電話番号、言語、メモ、予約番号を受け取ります。体験の運営と、あなたへの連絡のために使います。"
          : "Some of our partner sites send us your booking. We receive your name, number of guests, email address, phone number, language, notes and booking number from that site. We use them to run your experience and to contact you about it."}
      </p>
      <p>
        {ja
          ? "ホストのオーナーと、担当のスタッフは、メールアドレス、電話番号、メモも見ます。"
          : "The host’s owner and the staff in charge also see your email address, phone number and notes."}
      </p>
    </>,
  };

  const inquiry: PrivacySection | null = s.inquiry ? {
    id: "privacy-inquiry",
    title: t("If you send us an inquiry", "問い合わせを送るとき"),
    body: <>
      <p>
        {ja
          ? "学校・企業の訪問、グループ、体験の掲載についての問い合わせ（問い合わせフォーム）を送ると、お名前、メールアドレス、メッセージ、任意の入力（団体名、目的、人数、日程、会場、予算、支払い方法など）、問い合わせを始めた入り口を保存します。入り口は、問い合わせフォーム・体験のページ・ホストのページなどで、体験やホストの名前も含みます。リンクに広告などの目印（utm_source・utm_medium・utm_campaign）が付いていたときは、それも保存します。"
          : "When you send an inquiry about a school or company visit, a group, or listing an experience (the inquiry form), we keep your name, your email address, your message, anything optional you fill in (such as your organisation, purpose, group size, dates, venue, budget or how it would be paid), and where you started the inquiry: the form itself, an experience page or a host’s page, with that experience’s or host’s name. If the link you came from carried campaign tags (utm_source, utm_medium and utm_campaign), we keep those too."}
      </p>
      <p>
        {ja
          ? "使い道は、お返事と、いっしょに計画することだけです。見るのは NIHO の事務局だけで、ホストは見ません。アクセス計測にも送りません。受け付けたことをお知らせするメールを1通お送りします（メールの送信事業者を通します）。同じ内容は、事務局にも届きます。問い合わせを送っても、予約や席の確保にはなりません。"
          : "We use it only to reply to you and to plan with you. Only the NIHO office sees it: hosts do not, and nothing is sent to analytics. We send you one email to confirm we received it, through our email provider; the same email goes to the NIHO office. Sending an inquiry does not book or reserve anything."}
      </p>
    </>,
  } : null;

  const reviews: PrivacySection | null = s.reviews ? {
    id: "privacy-reviews",
    title: t("If you write a review", "レビューを書くとき"),
    body: <>
      <p>
        {ja
          ? "体験のあとにメールで届くリンクからレビューを書くと、星の数、感想、選んだ「よかった点」、あなたが入力した表示名、入力したときは出身地（任意）を保存します。送ったとたんに、その体験のページに公開されます。"
          : "If you write a review from the link in the email we send after your experience, we keep your star rating, your review, the good points you choose, the display name you enter and, if you give it, where you are from (optional). It is published on the experience’s page as soon as you send it."}
      </p>
      <p>
        {ja
          ? "ホストへの非公開のメモ（任意）は、公開しません。ホストだけが読みます。メールアドレス・電話番号・予約のお名前は、レビューに載りません。"
          : "A private note to the host (optional) is not published: only the host reads it. Your email address, phone number and booking name are not shown with the review."}
      </p>
      <p>
        {ja
          ? <>いまは、送ったレビューを自分で直したり消したりはできません。お願いは、このページの最後の窓口（<ContactMail />）へどうぞ。</>
          : <>For now you can’t edit or delete a review yourself. To ask about one, use the contact at the end of this page (<ContactMail />).</>}
      </p>
    </>,
  } : null;

  const account: PrivacySection | null = s.travelerAccounts ? {
    id: "privacy-account",
    title: t("If you log in with an account", "アカウントでログインしたとき"),
    body: <>
      <p>
        {ja
          ? "ログインは任意で、ログインしなくても予約できます。NIHO アカウントでログインすると、NIHO アカウントの識別番号と、ログインした日時を保存します。NIHO から、お名前やメールアドレスは受け取りません。"
          : "Logging in is optional: you can still book as a guest. When you log in with a NIHO account, we keep that account’s identifier and when you logged in. We do not receive your name or email address from NIHO."}
      </p>
      <p>
        {ja
          ? "いまのアカウントには、予約・メッセージ・レビューは結び付いていません。ログインの記録は、使わないまま14日（最長30日）で切れます。"
          : "Nothing in the account is tied to your bookings, messages or reviews yet. A login ends after 14 days without use, and after 30 days at most."}
      </p>
    </>,
  } : null;

  const why: PrivacySection = {
    id: "privacy-why",
    title: t("Why we use it", "使い道"),
    body: <p>
      {ja
        ? (s.twoSalesPlans
          ? "予約を進めるため、予約のメールを送るため、ホストが当日の準備をするため、予約の連絡先として返事をするため。"
          : "予約を進めるため、予約のメールを送るため、ホストが当日の準備をして返事をするため。")
        : (s.twoSalesPlans
          ? "To run your booking, send booking emails, help the host prepare for your visit, and let your booking contact reply to you."
          : "To run your booking, to send you booking emails, and to let the host prepare for your visit and reply to you.")}
    </p>,
  };

  const emailKinds = ja
    ? ["予約ページのリンク", "ホストの返信の知らせ", "取消・返金の知らせ", "前日の集合場所の案内", ...(s.reviews ? ["レビューのお願い"] : []), ...(s.inquiry ? ["問い合わせを受け付けたお知らせ"] : [])]
    : ["the link to your booking page", "notices of the host’s replies", "notices of cancellations and refunds", "the meeting-place guide the day before", ...(s.reviews ? ["review requests"] : []), ...(s.inquiry ? ["the confirmation of an inquiry"] : [])];

  const who: PrivacySection = {
    id: "privacy-who",
    title: t("Who sees or handles it", "だれが見る・扱うか"),
    body: <PrivacyList>
      {s.twoSalesPlans ? <li>
        {ja ? <>
          <B>ホスト：</B>体験を行うのに必要な予約の内容（日時、人数、お名前、言語、会うために必要な答え、メモ、入力したときは電話番号）を受け取ります。NIHO サポートの予約では、予約のメッセージ・変更・返金を NIHO Travel のサポートが担当します。独立販売では、ホストが販売者として担当します。
        </> : <>
          <B>Your host</B> receives the booking details needed to run the experience: the date and time, party size, names, languages, your answers needed for the meeting or participation, your note, and your phone number if you gave one. For NIHO Support bookings, the NIHO Travel support team handles booking messages, changes and refunds. For Independent Sales, the host is the seller and handles them.
        </>}
      </li> : <li>
        {ja
          ? <><B>ホスト：</B>お名前、人数、言語、メモ、答え、メッセージを見ます。メールアドレスは見ません。電話番号を入力したときは、その日のホストの画面にだけ出ます。</>
          : <><B>The host</B> sees your name, party size, language, note, answers and messages. Your phone number, if you gave one, appears only on the host’s page for your date. The host never sees your email address.</>}
      </li>}
      <li>
        {ja
          ? <><B>Stripe：</B>お支払いを受け付けます。カード番号は Stripe のページで入力するため、こちらには届きません。Stripe には、メールアドレス、体験名、金額、予約番号を渡します（お名前は渡しません）。お支払いは、ホストの Stripe アカウントで受け付けます{s.twoSalesPlans ? "（NIHO サポートの予約では NIHO のアカウント）" : ""}。</>
          : <><B>Stripe</B> takes your payment. You enter your card details on Stripe’s page, so we never see them. We pass Stripe your email address, the experience name, the amount and the booking number (not your name). The payment goes to the host’s Stripe account{s.twoSalesPlans ? " (to NIHO’s account for NIHO Support bookings)" : ""}.</>}
      </li>
      <li>
        {ja
          ? <><B>メールの送信事業者：</B>こちらから送るメールを届けます。種類は、{joinItems(emailKinds, s.locale)}です。</>
          : <><B>Our email provider</B> delivers the emails we send you: {joinItems(emailKinds, s.locale)}.</>}
      </li>
      <li>
        {ja
          ? <><B>Anthropic（Claude の提供元）：</B>翻訳を使うとき、英語で書かれたあなたのメッセージの文章を、ホストのために日本語へ翻訳する目的で受け取ります。ホストの返信の文章も、あなたが読む英語の案を作るために受け取ります。{s.reviews ? "ホストが頼んだときは、レビューの文章も翻訳のために受け取ります。" : ""}お名前、メールアドレス、予約の内容は送りません。メッセージに書いた内容は、そのまま送られます。</>
          : <><B>Anthropic</B>, the company behind Claude. When translation is used, it receives the text of your messages written in English, to translate them into Japanese for the host, and the text of the host’s replies, to help draft the English you read. {s.reviews ? "When a host asks, it also receives the text of a review to translate it. " : ""}We send only the message text, not your name, email address or booking details; what you write in a message is sent as you wrote it.</>}
      </li>
      <li>
        {ja
          ? <><B>NIHO の事務局：</B>助けが必要なときや、お支払い・返金・取消の確認が要るときに、予約を開きます。</>
          : <><B>NIHO support</B> can open your booking when you ask for help, or when a payment, refund or cancellation needs attention.</>}
      </li>
      <li>
        {ja
          ? <><B>Mapbox（地図）：</B>体験のページに地図が出るとき、あなたのブラウザーが Mapbox に直接つながります。地図の画像の要求と、IP アドレスが Mapbox に渡ります。</>
          : <><B>Mapbox</B> draws the maps. When an experience page shows a map, your browser connects to Mapbox directly, so Mapbox receives the request for the map and your IP address.</>}
      </li>
      <li>
        {ja
          ? <><B>YouTube：</B>動画の再生ボタンを押したときだけ、あなたのブラウザーが YouTube（プライバシー強化モード）に要求を送ります。</>
          : <><B>YouTube</B> (privacy-enhanced mode): your browser sends it a request only when you press play on a video.</>}
      </li>
      <li>
        {ja
          ? <><B>Cloudflare・Google Cloud：</B>このサイトは Cloudflare を通して届き、Google Cloud で動いています。写真もここに保存します。ブラウザーの要求（IP アドレスを含みます）が、ここを通ります。</>
          : <><B>Cloudflare and Google Cloud:</B> this site is delivered through Cloudflare and runs on Google Cloud, which also stores its photos. Your browser’s requests, including your IP address, pass through them.</>}
      </li>
    </PrivacyList>,
  };

  const abroad: PrivacySection = {
    id: "privacy-abroad",
    title: t("Sending details to other countries", "外国への提供"),
    body: <p>
      {ja
        ? "Stripe・Anthropic・Google・Mapbox など、アメリカ合衆国などの外国の事業者に、上に書いた情報を渡します。"
        : "We pass the details described above to companies in other countries, such as the United States, including Stripe, Anthropic, Google and Mapbox."}
    </p>,
  };

  const time: PrivacySection = {
    id: "privacy-time",
    title: t("How long we keep it", "保存する期間"),
    body: <PrivacyList>
      <li>
        {ja
          ? "予約の情報（お名前・メールアドレス・電話番号・メモ・答え・広告などの目印・取消の理由）と、ホストとのメッセージは、体験の1年後に消します。取り消した予約は、取消の1年後に消します。消したあとも、予約の日にち・人数・金額は、お名前などを付けずに残します。"
          : "Your details and your messages with the host are deleted one year after the experience. For a cancelled booking, that is one year after the cancellation. We keep the booking’s date, party size and amount, without your details."}
      </li>
      <li>
        {ja
          ? "支払いの確認、返金、取消の相談が続いているときは、終わるまで残します。"
          : "If a payment review, a refund or a cancellation request is still open, we keep them until it is settled."}
      </li>
      <li>
        {ja ? "予約前の質問は、最後のメッセージの1年後に消します。" : "Questions you ask before booking are deleted one year after the last message."}
      </li>
      <li>
        {ja
          ? "パートナーサイトから受け取った情報は、体験の1年後（取り消した予約は、取消の1年後）に消します。"
          : "What a partner site sent us is deleted one year after the experience (for a cancelled booking, one year after the cancellation)."}
      </li>
      {s.inquiry ? <li>
        {ja
          ? "問い合わせは、対応が終わった（「完了」にした）1年後に消します。事務局が月に1回、手で確かめて消します。ご本人からの削除のお願いには、すぐ手で消します。対応が終わっていないものは、終わるまで残ります。"
          : "An inquiry is deleted one year after we mark it done. The office checks once a month and deletes them by hand; if you ask us to delete yours, we do it right away. One we have not finished with stays until we do."}
      </li> : null}
      {s.trafficCounts ? <li>
        {ja
          ? "アクセスの計測で数えたできごと（タブの中だけの印を含む）は、2日以内に日ごとの数にまとめて消します。日ごとの数（人の情報を持たない数）は、2年残します。"
          : "The events counted for visit counts (with the tab-only mark) are folded into daily counts and deleted within two days. The daily counts, which hold nothing about a person, are kept for two years."}
      </li> : null}
      {s.reviews ? <li>
        {ja
          ? "レビューは、自動では消えません。"
          : "Reviews are not deleted automatically."}
      </li> : null}
      {s.travelerAccounts ? <li>
        {ja
          ? <>アカウントのログインの記録は、使わないまま14日（最長30日）で切れます。アカウントそのものを消す決まった期限は、まだありません。消したいときは、このページの最後の窓口（<ContactMail />）へご連絡ください。</>
          : <>A login ends after 14 days without use (30 days at most). There is no set period for deleting the account itself yet; to have it deleted, contact us at the address at the end of this page (<ContactMail />).</>}
      </li> : null}
    </PrivacyList>,
  };

  const cookies: PrivacySection = {
    id: "privacy-cookies",
    title: t("Cookies", "クッキー"),
    body: <>
      <p>
        {ja
          ? "予約ページは、予約ごとに1つ、必須のクッキーを使います。メールのリンクを開いたあとに付き、その予約だけを開いたままにします。ページのスクリプトからは読めません（HttpOnly）。最長で体験の30日後まで続き、ログアウトしたときや、30日開かないときは、その前に切れます。"
          : "Your booking page uses one strictly necessary cookie for each booking. It is set after you open the link in your booking email, keeps that one booking open in your browser and can’t be read by scripts on the page (HttpOnly). It lasts until 30 days after the experience at the latest, and sooner if you sign out or don’t open the page for 30 days."}
      </p>
      {s.travelerAccounts ? <p>
        {ja
          ? "ログインすると、ログインを保つための必須のクッキーがもう1つ付きます。"
          : "If you log in, one more strictly necessary cookie keeps you logged in."}
      </p> : null}
      {!ja && s.analytics ? <p>
        Google Analytics sets a first-party analytics cookie for this site only. It expires after 60 days. If you turn analytics off, we save that
        choice in this browser for up to 180 days. You can turn it back on below. Your choice does not affect booking.
      </p> : null}
      <p>
        {ja
          ? "日本語のページ（/ja）では、アクセス計測のクッキーを使いません。予約ページと返信のページは、アクセス計測に何も送りません。"
          : "Your booking page and the reply page don’t send anything to our analytics."}
      </p>
    </>,
  };

  // NIHO Travel の自前の計測（#945、docs/host-analytics.md）：日英とも同じことを言う。Google アナリティクス（英語のページだけ）は別に書く。
  const ownCounts = s.trafficCounts ? (ja ? <>
    <p>
      ホストが自分の体験のページの見られ方を知るために、NIHO Travel は体験のページ（日本語・英語、ホストのサイトに埋め込んだ予約を含む）で、
      次のことを自分で数えています：ページを開いた、日程を開いた、日付を選んだ（その日・空きがあるか・人数）、支払いへ進んだ、写真・説明・料金・レビューが
      画面に入った、ページを見ていた時間（10秒・30秒・1分・3分を越えたか）。一覧・トップ・記事では、体験のカードが表示された・押されたことも数えます。
      体験の一覧で日付を選んだときは、絞り込みにかけた体験ごとに（表示されなかったものも）、その日と空きがあるか（人数を選んでいれば人数も）を数えます。
      どこから来たかは、検索・Instagram などの種類、ホストの共有リンクの印、キャンペーンの印（utm）から、種類だけを数えます。
    </p>
    <p>
      クッキーは使いません。IP アドレス、ページの URL、検索した言葉、お名前やメールアドレスは残しません。人数を数えるために、ブラウザーのタブの中だけで使う
      使い捨ての印（sessionStorage の乱数）を使い、その日のうちに数えます。印は同じタブの中では同じで、タブを閉じると使われなくなります。数えたあと（最長2日）は
      印も消すので、日ごとの数から人をたどることはできません。速すぎる送信を除くために IP アドレスをその場で使いますが、保存しません。
      ブラウザーが「トラッキングしない」（Do Not Track・Global Privacy Control）を送っているときは数えません。
    </p>
    <p>
      数えたできごとは、2日以内に日ごとの数（体験・言語・どこから来たか・できごとごと）にまとめて消し、日ごとの数を2年残します。ホストが見られるのは、
      自分の体験の数だけです。予約のあとのページ（予約ページ・返信のページ）、会員・ホスト・管理のページでは数えません。
    </p>
  </> : <>
    <p>
      So hosts can see how their experience pages are found and used, NIHO Travel counts a few things itself on experience pages (English and
      Japanese, including the booking widget on hosts’ own sites): a page being opened, the dates being opened, a date being chosen (the date,
      whether it has places, and the party size), checkout being started, the photos, description, price or reviews coming into view, and how
      long the page stays in view (past 10 seconds, 30 seconds, 1 minute and 3 minutes). On our lists, home page and guides we also count an
      experience card being shown or tapped. When you choose a date on our experience list, we count that date for each experience the filter was
      applied to (including those not shown), with whether it has places (and the party size, if you chose one). For where you came from, we count only the kind of place: a search
      engine, Instagram and the like, a host’s share link, or campaign tags (utm).
    </p>
    <p>
      This uses no cookies. We don’t keep your IP address, page addresses, search terms, name or email address. To count people, your browser
      keeps a random mark for this tab only (in session storage), and we count it within the day. The mark stays the same within the tab and is
      no longer used once you close it; after counting (within two days) the marks are deleted too, so the daily counts can’t be traced back to
      anyone. We use your IP address only in the moment to filter out floods of requests, and don’t keep it. If your browser sends Do Not Track
      or Global Privacy Control, nothing is counted.
    </p>
    <p>
      Within two days the counted events are folded into daily counts (per experience, language, kind of source and event) and deleted; the daily
      counts are kept for two years. Each host sees only the counts for their own experiences. Pages after booking (your booking page and the reply
      page), and member, host and admin pages are not counted.
    </p>
  </>) : null;

  const analytics: PrivacySection | null = s.analytics || s.trafficCounts ? {
    id: "privacy-analytics",
    title: t("Visit counts", "アクセスの計測"),
    // 日本語のページ（/ja）には Google アナリティクスも Umami も読み込まない（(ja)/ja/layout.tsx）。英語のページでだけ数える。
    // The Japanese pages load neither Google Analytics nor Umami, so the Japanese reader is told that, and where English pages differ.
    body: ja ? <>
      {ownCounts}
      {s.analytics ? <>
        <p>日本語のページ（/ja）では、Google アナリティクスを使いません。</p>
        <p>
          英語のページでは、{s.trafficCounts ? "これとは別に、" : ""}一部の公開ページの訪問数を数えるために Google アナリティクスを使っています。送る内容と、計測をオフにする設定は、
          <Link href="/privacy#privacy-analytics" lang="en" className={PRIVACY_LINK}>英語の Privacy ページ</Link>にあります。
        </p>
      </> : null}
    </> : <>
      {ownCounts}
      {s.analytics ? <>
      <p>
        {s.trafficCounts ? "Separately, we" : "We"} use Google Analytics (Google LLC) by default to count visits to selected public pages. Your browser sends Google the public page path,
        permitted campaign tags, a general page title, the origin of the site you came from, a pseudonymous browser identifier and session details
        from the first-party analytics cookie, and browser and device details. Google may also automatically receive standard events such as
        first_visit and session_start for visit and session counts. Google receives the IP address used to make the connection and says it does not
        log or store IP addresses. We use this only to understand visits to selected public pages and improve those pages.
      </p>
      <p>
        We do not send your name, email address, messages, booking details or payment information, and do not configure custom booking or funnel events.
        Booking, member, host and admin pages are excluded. You can turn analytics off using the setting below; after you do, the tag is disabled and
        no analytics is sent. If your browser sends a Do Not Track signal, analytics stays off.
        Google Signals, User-ID and ad personalization are off. Google’s user-level and event-level data retention is set to 2 months; standard
        aggregated reports are not removed by that setting.
      </p>
      <p><AnalyticsPrivacyControl /></p>
      </> : null}
    </>,
  } : null;

  return [keep, partners, inquiry, reviews, account, why, who, abroad, time, cookies, analytics].filter((section): section is PrivacySection => section !== null);
}

/**
 * The last section: who handles the details and where to ask. It follows the host and writer sections because it answers for all of them.
 * The business, its address, the person in charge and the contact are the owner's (decision 2026-12-02, #892). The four lines come in the
 * same order in both languages. The company's name is Japanese in the English page too (`lang="ja"`): there is no English name.
 */
export function contactSection(s: PrivacySettings): PrivacySection {
  const ja = s.locale === "ja";
  const helpHref = ja ? "/ja/help" : "/help";
  const contact: PrivacySection = {
    id: "privacy-contact",
    title: ja ? "質問・請求の窓口" : "Questions or requests",
    body: <>
      <PrivacyList>
        <li>
          {ja
            ? <><B>個人情報を取り扱う事業者：</B><span className="whitespace-nowrap">NIHO株式会社</span></>
            : <><B>Business that handles your details:</B> <span lang="ja" className="whitespace-nowrap">NIHO株式会社</span></>}
        </li>
        <li>
          {ja
            ? <><B>所在地：</B>神奈川県鎌倉市御成町11-12 2F</>
            : <><B>Address:</B> 2F, 11-12 Onarimachi, Kamakura, Kanagawa, Japan</>}
        </li>
        <li>
          {ja ? <><B>責任者：</B>高浜拓也</> : <><B>Person in charge:</B> Takuya Takahama</>}
        </li>
        <li>
          {ja
            ? <><B>窓口：</B><ContactMail />（情報についての質問、訂正・削除・開示のお願い）</>
            : <><B>Contact:</B> <ContactMail /> (questions about your details, and requests to correct, delete or disclose them)</>}
        </li>
      </PrivacyList>
      <p>
        {ja ? <>
          予約についてなら、予約のメールに返信するか、<Link href={helpHref} className={PRIVACY_LINK}>予約のヘルプ</Link>からもご連絡いただけます。
        </> : <>
          About a booking, you can also reply to any booking email or go to{" "}
          <Link href={helpHref} className={PRIVACY_LINK}>Booking help</Link>.
        </>}
      </p>
      {s.policyUrl ? <p>
        {ja ? "NIHO の個人情報の取り扱いについて：" : "More about how NIHO handles personal information: "}
        <a href={s.policyUrl} target="_blank" rel="noopener noreferrer" className={PRIVACY_LINK}>{ja ? "NIHO のプライバシーポリシー" : "NIHO privacy policy"}</a>{ja ? "。" : "."}
      </p> : null}
    </>,
  };

  return contact;
}
