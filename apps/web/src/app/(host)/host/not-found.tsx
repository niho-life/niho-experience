import { config } from "@/lib/config";
import { hostButtonClass, HOST_HEADING } from "@/components/host/host-ui";
import { HOST_HOME_PATH } from "@/lib/host/routes";
import { hostIntroPath } from "@/lib/host/intro-path";

export default function HostNotFound() {
  // Plain links: /host is the traveler site's root, and the console may be switched off.
  const href = config.hostConsoleEnabled ? HOST_HOME_PATH : hostIntroPath();
  return (
    <main id="main" className="mx-auto w-full max-w-xl px-4 py-16">
      <h1 className={["text-title", (`${HOST_HEADING} `)].filter(Boolean).join(" ")}>ページが見つかりません</h1>
      <p className="mt-3 text-muted">URL が正しいかお確かめください。</p>
      <p className="mt-8">
        <a href={href} className={hostButtonClass("primary")}>{config.hostConsoleEnabled ? "ホストの画面へ" : "体験の提供について"}</a>
      </p>
    </main>
  );
}
