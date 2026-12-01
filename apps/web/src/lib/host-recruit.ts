import { SALES_PLAN_BASIS_POINTS } from "./ja-service-copy";

/**
 * ホスト募集のページ（`/host`・`/ja/host`、#889）の言葉。日英で同じ部品・同じ順（#658）で、言葉だけを変える。
 * 順は「何ができるか → はじめるまで → 売り方 → 質問」。手数料を最初に出さない。約束（返事の時間・収入・何日で公開など）は書かない。
 * 売り方の比較は今の2プラン（NIHOサポート15%・独立販売10%）だけ、`docs/experience-sales-plans.md`・`experience-sales-terms.md` の事実と同じ。
 */
export interface HostRecruitCopy {
  readonly hero: { readonly title: string; readonly lead: string; readonly photoAlt: string };
  readonly actions: {
    readonly start: string;
    /** 登録が開いているときの副ボタン。閉じているときは、これが主ボタンになる。 */
    readonly consult: string;
    readonly consultOnly: string;
    readonly freeNote: string;
    readonly loginPrompt: string;
    readonly login: string;
    /** ログイン済みの人に、上に出す一行。 */
    readonly signedIn: string;
    readonly toConsole: string;
    readonly hostConsoleLanguage: string | null;
  };
  /** 「NIHO アカウント」とは何か、1行。 */
  readonly account: string;
  readonly examplesTitle: string;
  readonly stepsTitle: string;
  readonly steps: readonly { readonly title: string; readonly body: string }[];
  readonly compare: {
    readonly title: string;
    readonly support: { readonly name: string; readonly rate: string; readonly short: string };
    readonly independent: { readonly name: string; readonly rate: string; readonly short: string };
    readonly rows: readonly { readonly label: string; readonly support: string; readonly independent: string }[];
    readonly exampleLabel: string;
    readonly exampleSupport: string;
    readonly exampleIndependent: string;
    readonly note: string;
  };
  readonly helpTitle: string;
  readonly help: readonly { readonly title: string; readonly body: string }[];
  readonly questionsTitle: string;
  readonly questions: readonly { readonly question: string; readonly answer: string }[];
  readonly closing: string;
  readonly legal: { readonly hostTerms: string; readonly supportTerms: string; readonly independentTerms: string };
}

const percent = (basisPoints: number) => `${basisPoints / 100}%`;
const SUPPORT_RATE = percent(SALES_PLAN_BASIS_POINTS.support);
const INDEPENDENT_RATE = percent(SALES_PLAN_BASIS_POINTS.independent);
/** 1万円の例（決済手数料込みの料率を引いた残り）。料率から出し、別の数字を書かない。 */
const received = (basisPoints: number) => (10_000 * (10_000 - basisPoints) / 10_000).toLocaleString("en-US");

export const HOST_RECRUIT: Readonly<Record<"ja" | "en", HostRecruitCopy>> = {
  ja: {
    hero: {
      title: "好きなことを、\n会いに来る人へ。",
      lead: "料理、手仕事、散歩、ひとつの食卓。鎌倉で続けていることを、小さな体験にできます。個人でも、お店でも、団体でも。",
      photoAlt: "NIHOの台所で、みんなで料理をしているところ",
    },
    actions: {
      start: "ホスト登録を始める",
      consult: "先に相談する",
      consultOnly: "体験の掲載を相談する",
      freeNote: "登録は無料です。",
      loginPrompt: "登録済みの方は",
      login: "ホスト画面にログイン",
      signedIn: "ログインしています。",
      toConsole: "ホスト画面へ",
      hostConsoleLanguage: null,
    },
    account: "NIHO アカウントは、無料のログイン用アカウントです。メールアドレスなどで、その場で作れます。",
    examplesTitle: "こんな体験が載っています",
    stepsTitle: "はじめるまで",
    steps: [
      { title: "登録する", body: "NIHO アカウントで登録し、掲載名と連絡用のメールを入れます。無料です。" },
      { title: "体験のページを作る", body: "写真と文章を入れます。日本語で書けば、英語に翻訳できます。" },
      { title: "公開する", body: "ページだけ先に公開できます。予約の受付は、あとから始められます。" },
      { title: "売り方を選んで、受付を始める", body: "開催日を入れて、予約を受け始めます。いつでも止められます。" },
    ],
    compare: {
      title: "売り方は、体験ごとに選べます",
      support: { name: "NIHO に任せる", rate: `NIHOサポート ${SUPPORT_RATE}`, short: "NIHOサポート" },
      independent: { name: "自分で売る", rate: `独立販売 ${INDEPENDENT_RATE}`, short: "独立販売" },
      rows: [
        { label: "お客さんとの連絡・返金", support: "NIHO の事務局", independent: "あなた" },
        { label: "契約の相手（販売者）", support: "NIHO Travel の運営法人", independent: "あなた" },
        { label: "始めるのに要る物", support: "なし（受取口座はあとで）", independent: "自分の Stripe と、販売者の名前・所在地・電話・メールアドレスの公開（法人は運営責任者名も）" },
        { label: "返金・異議申立てのとき", support: "売上から引いた額で、報酬を計算します", independent: "それに伴う損失は、あなたが負担します" },
        { label: "お金が届く日", support: "開催した月の翌月15日", independent: "あなたの Stripe の設定のとおり" },
      ],
      exampleLabel: "1万円の予約で",
      exampleSupport: `${received(SALES_PLAN_BASIS_POINTS.support)}円を受け取る`,
      exampleIndependent: `${received(SALES_PLAN_BASIS_POINTS.independent)}円を受け取る`,
      note: "登録もページの公開も無料です。手数料は予約が入ったときだけで、決済手数料を含みます。例は、返金がなかったときの額です。",
    },
    helpTitle: "NIHO が手伝うこと",
    help: [
      { title: "英語の下書き", body: "日本語で書いたページを、英語に翻訳した下書きを作れます。" },
      { title: "Google カレンダーとつなぐ", body: "予定のある時間は、自動で受付を止めます。見るのは予定の有無だけで、中身は見ません。" },
      { title: "スタッフと分担する", body: "独立販売では、スタッフを招いて、予約の確認と返信を分担できます。" },
    ],
    questionsTitle: "よくある質問",
    questions: [
      { question: "英語が話せなくてもできますか", answer: "できます。ページは日本語で書いて、英語に翻訳できます。当日に使える言葉は、体験のページに正直に書いてください。" },
      { question: "住所や電話番号は公開されますか", answer: "独立販売のときだけ、販売者として、名前・所在地・電話番号・メールアドレスが公開されます。法人は運営責任者名も公開されます（法律で決まっています）。NIHOサポートでは、NIHO Travel の運営法人が販売者です。" },
      { question: "毎週できなくても大丈夫ですか", answer: "大丈夫です。開催日は、あなたが入れた日だけです。" },
      { question: "名前や種別はあとで変えられますか", answer: "変えられます。掲載名と、個人かお店かの種別は、登録のあとに「プロフィール」から直せます。" },
      { question: "無料の体験も載せられますか", answer: "載せられます。料金は0円にもできます。" },
      { question: "やめたくなったら", answer: "ページも予約の受付も、いつでも自分で止められます。登録そのものを取り消したいときは、事務局へ連絡してください。" },
      { question: "確定申告・保険・許可のことは", answer: "人によって違うので、個別にご相談ください。" },
      { question: "困ったときは、誰に聞けますか", answer: "「先に相談する」から、または info@niho.life へ。" },
    ],
    closing: "まずは、話してみませんか",
    legal: { hostTerms: "ホスト規約", supportTerms: "NIHOサポートの条件", independentTerms: "独立販売の条件" },
  },
  en: {
    hero: {
      title: "Share what you love\nwith travelers.",
      lead: "Cooking, a craft, a favorite walk, one table. Turn what you already do in Kamakura into a small experience. As a person, a shop or a group.",
      photoAlt: "Neighbors cooking together in the NIHO kitchen",
    },
    actions: {
      start: "Start as a host",
      consult: "Talk with us first",
      consultOnly: "Ask about listing an experience",
      freeNote: "Registration is free.",
      loginPrompt: "Already registered?",
      login: "Sign in to your host page",
      signedIn: "You are signed in.",
      toConsole: "Go to your host page",
      hostConsoleLanguage: "The host dashboard is available in Japanese only.",
    },
    account: "A NIHO account is a free sign-in account. You can create one with your email address, right when you start.",
    examplesTitle: "Experiences on NIHO Travel",
    stepsTitle: "How to get started",
    steps: [
      { title: "Register", body: "Sign up with a NIHO account and enter your public name and a contact email. It is free." },
      { title: "Build your experience page", body: "Add photos and a description. Write in Japanese and we can translate it into English." },
      { title: "Publish", body: "You can publish the page first. Taking bookings can start later." },
      { title: "Choose how to sell, and start taking bookings", body: "Add the dates you can host and start taking bookings. You can stop at any time." },
    ],
    compare: {
      title: "Choose how to sell, experience by experience",
      support: { name: "NIHO handles it", rate: `NIHO Support ${SUPPORT_RATE}`, short: "NIHO Support" },
      independent: { name: "You handle it", rate: `Independent ${INDEPENDENT_RATE}`, short: "Independent" },
      rows: [
        { label: "Guest messages and refunds", support: "NIHO's support team", independent: "You" },
        { label: "Who guests contract with (the seller)", support: "The company that runs NIHO Travel", independent: "You" },
        { label: "What you need to start", support: "Nothing (set up payouts later)", independent: "Your own Stripe account, and the seller's name, address, phone and email shown publicly (a company's responsible person too)" },
        { label: "If there is a refund or a dispute", support: "It is taken off the sales amount before your earnings are worked out", independent: "Any loss from it is yours" },
        { label: "When the money arrives", support: "The 15th of the month after the experience", independent: "As set in your Stripe account" },
      ],
      exampleLabel: "On a ¥10,000 booking",
      exampleSupport: `You receive ¥${received(SALES_PLAN_BASIS_POINTS.support)}`,
      exampleIndependent: `You receive ¥${received(SALES_PLAN_BASIS_POINTS.independent)}`,
      note: "Registering and publishing a page are free. A fee applies only when a booking comes in, and it includes payment processing. The example is for a booking with no refund.",
    },
    helpTitle: "What NIHO helps with",
    help: [
      { title: "An English draft", body: "Write the page in Japanese and we can draft the English for you." },
      { title: "Connect Google Calendar", body: "Times when you are busy stop taking bookings by themselves. We read only whether you are busy, not what is in the event." },
      { title: "Share the work with staff", body: "With Independent, you can invite staff to share checking bookings and replying to guests." },
    ],
    questionsTitle: "Common questions",
    questions: [
      { question: "Can I host if I don't speak English?", answer: "Yes. Write the page in Japanese and we can translate it. Say honestly on the page which languages you can use on the day." },
      { question: "Are my address and phone number made public?", answer: "Only with Independent, where you are the seller: the law requires the seller's name, address, phone number and email address to be shown, and a company's responsible person too. With NIHO Support, the company that runs NIHO Travel is the seller." },
      { question: "Is it fine if I can't host every week?", answer: "Yes. Your dates are only the ones you add." },
      { question: "Can I change my name or type later?", answer: "Yes. You can edit your public name and whether you are a person or a business under Profile after you register." },
      { question: "Can I list a free experience?", answer: "Yes. The price can be ¥0." },
      { question: "What if I want to stop?", answer: "You can stop your page and bookings yourself at any time. To cancel your registration, contact us." },
      { question: "What about tax filing, insurance and permits?", answer: "These depend on the person, so please ask us about your case." },
      { question: "Who can I ask for help?", answer: "Use “Talk with us first”, or write to info@niho.life." },
    ],
    closing: "Let's talk first",
    legal: { hostTerms: "Host terms", supportTerms: "NIHO Support terms", independentTerms: "Independent terms" },
  },
};

/**
 * 英訳が使えない設定のときの文（#912）。「英語に翻訳できます」とは書かず、英語の文は自分で書くか、事務局に相談できる、の範囲にする。
 * 使えるとき（`translation: true`）は `HOST_RECRUIT` のまま。
 */
const WITHOUT_TRANSLATION = {
  ja: {
    step: { title: "体験のページを作る", body: "写真と文章を入れます。英語の文は、ご自身で書くか、事務局に相談できます。" },
    firstQuestion: { question: "英語が話せなくてもできますか", answer: "できます。ページは日本語でも書けます。英語の文は、ご自身で書くか、事務局に相談できます。当日に使える言葉は、体験のページに正直に書いてください。" },
  },
  en: {
    step: { title: "Build your experience page", body: "Add photos and a description. You can write the English yourself, or ask us for help." },
    firstQuestion: { question: "Can I host if I don't speak English?", answer: "Yes. You can write the page in Japanese. For the English text, write it yourself or ask us for help. Say honestly on the page which languages you can use on the day." },
  },
} as const;

export function hostRecruitCopy(locale: "ja" | "en", { translation }: { translation: boolean }): HostRecruitCopy {
  const copy = HOST_RECRUIT[locale];
  if (translation) return copy;
  const without = WITHOUT_TRANSLATION[locale];
  return {
    ...copy,
    steps: copy.steps.map((step, index) => (index === 1 ? without.step : step)),
    // 「英語の下書き」（翻訳の下書き）の項目は出さない
    help: copy.help.filter((item) => item.title !== (locale === "ja" ? "英語の下書き" : "An English draft")),
    questions: copy.questions.map((item, index) => (index === 0 ? without.firstQuestion : item)),
  };
}
