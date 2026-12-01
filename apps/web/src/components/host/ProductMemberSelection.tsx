"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { MemberProfileRef, ProductMemberSelection as Selection } from "@niho-experience/experience-store";
import { HOST_PROFILE_PATH, withProvider } from "@/lib/host/routes";
import { consoleButtonClass } from "./host-ui";

const MAX_MEMBERS = 3;
const memberKey = ({ providerId, memberId }: MemberProfileRef) => JSON.stringify([providerId, memberId]);
const sameSelection = (left: readonly MemberProfileRef[], right: readonly MemberProfileRef[]) => left.map(memberKey).join() === right.map(memberKey).join();

export type ProductMemberSelectionModel = {
  data: Selection | null;
  selected: Selection["selected"];
  options: readonly (MemberProfileRef & { readonly name: string | null })[];
  busy: boolean;
  dirty: boolean;
  error: string;
  status: string;
  setSelected: (selected: Selection["selected"]) => void;
  reload: (preserveSelected?: boolean) => Promise<void>;
  save: () => Promise<boolean>;
};

/** Keep the member draft above the four editor tabs so switching tabs never loses the unpublished order. */
export function useProductMemberSelection(input: { providerId: string; productId: string } | null): ProductMemberSelectionModel {
  const url = input ? `/host/api/products/${encodeURIComponent(input.productId)}/members?providerId=${encodeURIComponent(input.providerId)}` : null;
  const [data, setData] = useState<Selection | null>(null);
  const [selected, setSelected] = useState<Selection["selected"]>([]);
  const [busy, setBusy] = useState(Boolean(url));
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const dirty = data !== null && !sameSelection(selected, data.selected);
  const options = useMemo(() => [
    ...(data?.options ?? []),
    ...(data?.selected ?? []).filter((member) => !data?.options.some((option) => memberKey(option) === memberKey(member))),
  ], [data]);

  const read = useCallback(async (preserveSelected = false) => {
    if (!url) { setData(null); setSelected([]); setBusy(false); return null; }
    setBusy(true);
    setError("");
    try {
      const response = await fetch(url, { cache: "no-store" });
      if (!response.ok) throw new Error();
      const next = await response.json() as Selection;
      setData(next);
      if (!preserveSelected) setSelected(next.selected);
      return next;
    } catch {
      setError("体験に出すメンバーを読み込めませんでした。入力済みの選択は保持しています。");
      return null;
    } finally { setBusy(false); }
  }, [url]);

  useEffect(() => {
    const controller = new AbortController();
    if (!url) return () => controller.abort();
    void fetch(url, { cache: "no-store", signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new Error();
      const next = await response.json() as Selection;
      if (!controller.signal.aborted) { setData(next); setSelected(next.selected); }
    }).catch(() => {
      if (!controller.signal.aborted) setError("体験に出すメンバーを読み込めませんでした。");
    }).finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [url]);

  const save = useCallback(async () => {
    if (!url || sameSelection(selected, data?.selected ?? [])) return true;
    if (!data || busy) return false;
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const response = await fetch(url, {
        method: "PUT", headers: { "content-type": "application/json" },
        body: JSON.stringify({ selected, expected: data.selected }),
      });
      if (response.ok) {
        const next = await response.json() as Selection;
        setData(next);
        setSelected(next.selected);
        setStatus("体験に出すメンバーを保存しました。");
        return true;
      }
      if (response.status === 409) {
        setBusy(false);
        const latest = await read(true);
        if (latest && sameSelection(latest.selected, selected)) {
          setData(latest);
          setSelected(latest.selected);
          setStatus("体験に出すメンバーの選択はすでに保存されています。");
          return true;
        }
        setError(latest
          ? "ほかの画面で体験に出すメンバーが変わりました。今の選択は保持しています。内容を確かめて、もう一度保存してください。"
          : "ほかの画面で体験に出すメンバーが変わりました。今の選択は保持しています。最新状態を読み込んでから保存してください。");
        return false;
      }
      setError("体験に出すメンバーを保存できませんでした。今の選択は保持しています。時間をおいて、もう一度保存してください。");
      return false;
    } catch {
      // The write may have reached the server. Re-read without replacing the live selection and reconcile exact success.
      setBusy(false);
      const latest = await read(true);
      if (latest && sameSelection(latest.selected, selected)) {
        setData(latest);
        setSelected(latest.selected);
        setStatus("体験に出すメンバーを保存しました。");
        return true;
      }
      setError(latest
        ? "保存結果を確認しましたが、今の選択はまだ反映されていません。選択は保持しています。もう一度保存してください。"
        : "保存結果を確認できませんでした。今の選択は保持しています。時間をおいて、もう一度保存してください。");
      return false;
    } finally { setBusy(false); }
  }, [busy, data, read, selected, url]);

  const changeSelected = (next: Selection["selected"]) => { setSelected(next); setStatus(""); setError(""); };
  return {
    data, selected, options, busy, dirty, error, status, setSelected: changeSelected,
    reload: (preserveSelected = true) => read(preserveSelected).then(() => undefined), save,
  };
}

export function ProductMemberSelection({ model, providerId, disabled = false }: {
  model: ProductMemberSelectionModel;
  providerId: string;
  disabled?: boolean;
}) {
  const { data, selected, options, busy, error, status } = model;
  const move = (index: number, direction: -1 | 1) => {
    const next = [...selected];
    const other = index + direction;
    if (!next[index] || !next[other]) return;
    [next[index], next[other]] = [next[other], next[index]];
    model.setSelected(next);
  };

  return <div className="space-y-3">
    <p className="text-body text-muted">公開中のプロフィールを最大3人選べます。選んだ順に体験ページへ表示します。</p>
    <fieldset disabled={busy || disabled || !data}>
      <legend className="sr-only">この体験に出すメンバー</legend>
      <div className="overflow-hidden rounded-xl border border-line-strong">
        {options.map((member) => {
          const key = memberKey(member);
          const index = selected.findIndex((entry) => memberKey(entry) === key);
          return <div className="flex min-h-12 items-center gap-2 border-t border-line px-3 py-2 first:border-t-0" key={key}>
            <label className="flex min-w-0 flex-1 items-center gap-2 text-label">
              <input type="checkbox" checked={index !== -1} disabled={index === -1 && selected.length >= MAX_MEMBERS} onChange={(event) => {
                model.setSelected(event.target.checked ? [...selected, member] : selected.filter((entry) => memberKey(entry) !== key));
              }} />
              <span className="min-w-0">{member.name ?? "現在は公開されていないメンバー"}{index !== -1 ? <small className="ml-1.5 text-muted">{index + 1}番目</small> : null}</span>
            </label>
            {index !== -1 ? <span className="flex shrink-0 gap-1">
              <button type="button" aria-label={`${member.name ?? "メンバー"}を前へ`} disabled={index === 0} onClick={() => move(index, -1)} className="size-8 rounded-lg text-muted hover:bg-sand disabled:opacity-30">↑</button>
              <button type="button" aria-label={`${member.name ?? "メンバー"}を後ろへ`} disabled={index === selected.length - 1} onClick={() => move(index, 1)} className="size-8 rounded-lg text-muted hover:bg-sand disabled:opacity-30">↓</button>
            </span> : null}
          </div>;
        })}
      </div>
    </fieldset>
    {data && options.length === 0 ? <p className="text-body text-muted">公開中のメンバーのプロフィールはありません。プロフィールの「あなた」で公開すると、ここで選べます。<Link className="text-action  text-moss underline" href={withProvider(HOST_PROFILE_PATH, providerId)}>あなたのプロフィールを編集</Link></p> : null}
    {busy && !data ? <p role="status" className="text-body text-muted">読み込み中です…</p> : null}
    {error ? <p role="alert" className="text-body text-danger">{error}</p> : null}
    {status ? <p role="status" className="text-body text-moss">{status}</p> : null}
    {!data && !busy ? <button type="button" className={consoleButtonClass("secondary", "sm")} onClick={() => void model.reload()}>再読み込み</button> : null}
  </div>;
}
