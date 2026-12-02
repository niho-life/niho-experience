"use client";

import { useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";
import { shareLinkUrl, type AnalyticsExperienceOption, type AnalyticsShareLinkRow } from "@/host/analytics";
import { qrSymbol } from "@/lib/qr";
import { withQuery } from "@/lib/host/routes";
import { HostConfirmDialog } from "./HostConfirmDialog";
import { HostNotice } from "./HostNotice";
import { HostProfileDialog, PROFILE_BUTTON } from "./HostProfileDialog";
import { HostSegmented } from "./HostSegmented";
import { QrCode } from "./QrCode";
import { consoleButtonClass, HOST_SURFACE } from "./host-ui";

/*
 * 共有リンク（#946）：置き場所ごとのリンク（`?l=<印>`）。作る（置き場所・体験・ページの言語）・コピー・QR（PNG で保存）・一覧（閲覧・予約）・消す。
 * 作る・消すのは OWNER だけ（API と store も確かめる）。メンバーは一覧・コピー・QR だけ。
 * ホストのページへのリンクは、公開のホストのページができるまで作らない（体験だけ）。
 */

const API = "/host/api/analytics/share-links";
const PLACEMENT_MAX = 60;
const BUTTON = consoleButtonClass("secondary", "sm");

/** 作ったリンク。`url` は、体験の公開ページの slug がこの画面に無いとき null（作れてはいるので、一覧を読み直して出す）。 */
type Created = { readonly url: string | null; readonly placement: string };

/** QR を PNG にして保存する（白地・4マスの余白つき、約1000px）。 */
function saveQrPng(value: string, fileName: string) {
  const symbol = qrSymbol(value);
  const scale = Math.max(8, Math.floor(1000 / symbol.size));
  const canvas = document.createElement("canvas");
  canvas.width = symbol.size * scale;
  canvas.height = symbol.size * scale;
  const context = canvas.getContext("2d");
  if (!context) return;
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.scale(scale, scale);
  context.fillStyle = "#1c1c1a";
  context.fill(new Path2D(symbol.path));
  canvas.toBlob((blob) => {
    if (!blob) return;
    const anchor = document.createElement("a");
    anchor.href = URL.createObjectURL(blob);
    anchor.download = fileName;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(anchor.href), 1_000);
  }, "image/png");
}

function CopyButton({ url, label = "コピー" }: { url: string; label?: string }) {
  const [state, setState] = useState<"copied" | "failed" | null>(null);
  return (
    <span className="contents">
      <button type="button" className={BUTTON} onClick={() => {
        setState(null);
        navigator.clipboard.writeText(url).then(() => setState("copied"), () => setState("failed"));
      }}>{label}</button>
      {state === "copied" ? <span role="status" className="text-meta self-center text-moss">コピーしました</span> : null}
      {state === "failed" ? <input readOnly value={url} aria-label="共有リンク（選んでコピー）" onFocus={(event) => event.currentTarget.select()} className="text-meta min-h-11 w-full basis-full rounded-[10px] border border-line-strong px-3 font-mono" /> : null}
      {state === "failed" ? <span role="alert" className="text-meta basis-full text-danger">自動でコピーできませんでした。上のリンクを選んでコピーしてください。</span> : null}
    </span>
  );
}

function QrPanel({ url, id, placement }: { url: string; id: string; placement: string }) {
  return (
    <div className="flex flex-wrap items-end gap-4">
      <QrCode value={url} label={`「${placement}」のリンクの QR コード`} className="w-40 rounded-lg border border-line" />
      <button type="button" className={BUTTON} onClick={() => saveQrPng(url, `niho-travel-qr-${id}.png`)}>画像を保存</button>
    </div>
  );
}

function CreateDialog({ experiences, initialProductId, providerId, origin, slugs, onClose, onCreated }: {
  experiences: readonly AnalyticsExperienceOption[];
  initialProductId: string | null;
  providerId: string;
  origin: string;
  slugs: Readonly<Record<string, string>>;
  onClose: () => void;
  onCreated: () => void;
}) {
  const shareable = experiences.filter((experience) => experience.shareable);
  const placementId = useId();
  const productId = useId();
  const formId = useId();
  const [placement, setPlacement] = useState("");
  const [product, setProduct] = useState(shareable.find((experience) => experience.id === initialProductId)?.id ?? shareable[0]?.id ?? "");
  const [locale, setLocale] = useState<"en" | "ja">("en");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<(Created & { id: string }) | null>(null);

  async function create() {
    const name = placement.trim();
    if (!name) { setError("置き場所を書いてください。"); return; }
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(withQuery(API, { providerId }), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ placement: name, productId: product, locale }),
      });
      const body = await response.json().catch(() => null) as { link?: { id: string; productId: string; locale: "en" | "ja"; placement: string } ; error?: string } | null;
      if (response.status === 201 && body?.link) {
        // 作れている（201）。slug がこの画面に無くても成功として一覧を読み直す（エラーにすると、作り直して同じリンクが2本になる）。
        const slug = slugs[body.link.productId];
        setCreated({ id: body.link.id, placement: body.link.placement, url: slug ? shareLinkUrl(origin, slug, body.link) : null });
        onCreated();
        return;
      }
      setError(body?.error === "not_public" ? "この体験は公開されていないので、リンクを作れません。"
        : body?.error === "limit" ? "共有リンクは100本までです。使っていないリンクを消してから作ってください。"
        : body?.error === "forbidden" ? "共有リンクを作れるのは、オーナーだけです。"
        : "リンクを作れませんでした。時間をおいて、もう一度お試しください。");
    } catch {
      setError("リンクを作れませんでした。通信を確かめて、もう一度お試しください。");
    } finally {
      setBusy(false);
    }
  }

  if (created) {
    return (
      <HostProfileDialog title="リンクを作りました" onClose={onClose} footer={<button type="button" onClick={onClose} className={PROFILE_BUTTON}>閉じる</button>}>
        <p className="text-body mt-3">「{created.placement}」に置くリンクです。ここから来た人は、流入経路で分かれて見えます。</p>
        {created.url ? <>
          <p className="text-meta mt-4 rounded-[10px] bg-sand px-3 py-2.5 font-mono [overflow-wrap:anywhere]" data-share-link-url>{created.url}</p>
          <div className="mt-3 flex flex-wrap gap-2"><CopyButton url={created.url} /></div>
          <div className="mt-5"><QrPanel url={created.url} id={created.id} placement={created.placement} /></div>
        </> : <p className="text-body mt-4 text-muted">リンクの URL と QR コードは、下の一覧から開けます。</p>}
      </HostProfileDialog>
    );
  }

  return (
    <HostProfileDialog title="共有リンクを作る" busy={busy} dirty={placement.trim().length > 0} onClose={onClose} footer={
      <div className="flex flex-wrap items-center justify-end gap-3 max-sm:w-full">
        <button type="button" onClick={onClose} disabled={busy} className={consoleButtonClass("ghost", "md")}>やめる</button>
        <button type="submit" form={formId} disabled={busy || !product} className={PROFILE_BUTTON}>{busy ? "作っています…" : "リンクを作る"}</button>
      </div>
    }>
      <form id={formId} noValidate onSubmit={(event) => { event.preventDefault(); void create(); }} className="mt-3 grid gap-5">
        <p className="text-body text-muted">置き場所ごとのリンク。流入経路で分かれて見えます。</p>
        <label htmlFor={placementId} className="text-label grid gap-2">置き場所
          <input id={placementId} value={placement} maxLength={PLACEMENT_MAX} required autoComplete="off"
            placeholder="例：Instagram のプロフィール、店頭のチラシ"
            onChange={(event) => setPlacement(event.currentTarget.value)}
            className="text-body min-h-11 w-full rounded-[10px] border border-line-strong bg-canvas px-3" />
        </label>
        <label htmlFor={productId} className="text-label grid gap-2">体験
          <select id={productId} value={product} onChange={(event) => setProduct(event.currentTarget.value)}
            className="text-body block min-h-11 w-full min-w-0 rounded-[10px] border border-line-strong bg-canvas px-3 text-ink">
            {shareable.map((experience) => <option key={experience.id} value={experience.id}>{experience.title}</option>)}
          </select>
        </label>
        <div className="grid gap-2">
          <span className="text-label">ページの言語</span>
          <HostSegmented label="ページの言語" current={locale} stretch items={[{ key: "en", label: "英語のページ" }, { key: "ja", label: "日本語のページ" }]} onSelect={(key) => setLocale(key === "ja" ? "ja" : "en")} />
        </div>
        {error ? <p role="alert" className="text-meta text-danger">{error}</p> : null}
      </form>
    </HostProfileDialog>
  );
}

function ShareLinkRow({ link, canManage, onDelete }: { link: AnalyticsShareLinkRow; canManage: boolean; onDelete: (link: AnalyticsShareLinkRow) => void }) {
  const [qr, setQr] = useState(false);
  return (
    <li data-share-link={link.id} className="border-t border-line px-4 py-4 first:border-t-0 md:px-6">
      <div className="grid grid-cols-1 items-center gap-x-4 gap-y-3 md:grid-cols-[minmax(0,1fr)_88px_88px_auto]">
        <div className="min-w-0">
          <p className="text-label [overflow-wrap:anywhere]">{link.placement}</p>
          <p className="text-meta text-muted [overflow-wrap:anywhere]">{link.target}・{link.localeLabel}</p>
        </div>
        <p className="text-meta flex gap-5 whitespace-nowrap tabular-nums md:contents">
          <span className="md:text-right"><span className="text-muted">閲覧 </span><span className="text-label">{link.viewsText}</span></span>
          <span className="md:text-right"><span className="text-muted">予約 </span><span className="text-label">{link.bookingsText}</span></span>
        </p>
        <div className="flex flex-wrap gap-2 md:justify-end">
          {link.url ? <CopyButton url={link.url} /> : <span className="text-meta self-center text-muted">ページが非公開</span>}
          {link.url ? <button type="button" aria-expanded={qr} className={BUTTON} onClick={() => setQr((open) => !open)}>QR コード</button> : null}
          {canManage ? <button type="button" className={BUTTON} onClick={() => onDelete(link)}>消す</button> : null}
        </div>
      </div>
      {qr && link.url ? <div className="mt-4"><QrPanel url={link.url} id={link.id} placement={link.placement} /></div> : null}
    </li>
  );
}

export function HostShareLinks({ links, canManage, experiences, selectedId, providerId, origin, slugs }: {
  links: readonly AnalyticsShareLinkRow[];
  canManage: boolean;
  experiences: readonly AnalyticsExperienceOption[];
  selectedId: string | null;
  providerId: string;
  origin: string;
  slugs: Readonly<Record<string, string>>;
}) {
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<AnalyticsShareLinkRow | null>(null);
  const [message, setMessage] = useState<{ tone: "stop" | "quiet"; text: string } | null>(null);
  const stay = useRef<HTMLButtonElement>(null);
  const canCreate = canManage && experiences.some((experience) => experience.shareable);

  async function remove(link: AnalyticsShareLinkRow) {
    setMessage(null);
    try {
      const response = await fetch(withQuery(`${API}/${link.id}`, { providerId }), { method: "DELETE" });
      const body = await response.json().catch(() => null) as { error?: string } | null;
      if (response.ok) {
        setMessage({ tone: "quiet", text: `「${link.placement}」のリンクを消しました。` });
        router.refresh();
        return;
      }
      // リンクが無い 404 だけ「もうありません」。ホストを開けない・止まっている 404 は、消せなかったと言う。
      if (response.status === 404 && body?.error === "link_not_found") {
        setMessage({ tone: "quiet", text: `「${link.placement}」のリンクは、もうありませんでした。` });
        router.refresh();
        return;
      }
      setMessage({ tone: "stop", text: response.status === 403 ? "共有リンクを消せるのは、オーナーだけです。" : "リンクを消せませんでした。画面を読み直して、もう一度お試しください。" });
    } catch {
      setMessage({ tone: "stop", text: "リンクを消せませんでした。通信を確かめて、もう一度お試しください。" });
    }
  }

  return (
    <section id="share-links" aria-labelledby="share-links-title" className="mt-12 scroll-mt-24 md:mt-14">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id="share-links-title" className="text-section font-sans text-ink">共有リンク</h2>
        {canCreate ? <button type="button" onClick={() => setCreating(true)} className={consoleButtonClass("secondary", "md")}>リンクを作る</button> : null}
      </div>
      <p className="text-meta mb-4 text-muted md:mb-5">
        置き場所ごとのリンク（Instagram のプロフィール、チラシの QR など）。ここから来た人は、流入経路で分かれて見えます。
        {canManage ? (canCreate ? "" : "公開中の体験ができると作れます。") : "作る・消すのは、オーナーだけです。"}
      </p>
      {message ? <div className="mb-4"><HostNotice tone={message.tone}>{message.text}</HostNotice></div> : null}
      {links.length
        ? <ul className={`${HOST_SURFACE} overflow-hidden`}>{links.map((link) => <ShareLinkRow key={link.id} link={link} canManage={canManage} onDelete={setDeleting} />)}</ul>
        : <p className="text-body text-muted">共有リンクは、まだありません。</p>}
      {creating ? <CreateDialog experiences={experiences} initialProductId={selectedId} providerId={providerId} origin={origin} slugs={slugs} onClose={() => setCreating(false)} onCreated={() => router.refresh()} /> : null}
      {deleting ? (
        <HostConfirmDialog
          title="このリンクを消しますか"
          description={`「${deleting.placement}」のリンクを消すと、配ったリンクや QR から来た人は、共有リンクとして数えられなくなります（体験のページは開けます。消したあと最大10分ほどは、まだ数えることがあります）。これまでの数は残ります。`}
          focusRef={stay}
          stayRef={stay}
          confirm={<button type="submit" className={consoleButtonClass("primary")}>消す</button>}
          onConfirm={() => void remove(deleting)}
          onClose={() => setDeleting(null)}
        />
      ) : null}
    </section>
  );
}
