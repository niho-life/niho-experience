"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

interface Props {
  readonly commandId: string;
  readonly payoutRef: string;
  readonly version: number;
}

export function AdminSupportPayoutArrival({ commandId, payoutRef, version }: Props) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = new FormData(event.currentTarget);
    const date = String(input.get("arrivedOn") ?? "");
    setPending(true);
    setError("");
    try {
      const response = await fetch("/admin/api/support-payout-statements/bank-arrival", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          commandId, payoutRef, expectedVersion: version, arrivedAtUtc: `${date}T00:00:00+09:00`,
          evidenceReference: String(input.get("evidenceReference") ?? "").trim(),
        }),
      });
      if (!response.ok) {
        setError(response.status === 409 ? "送金の状態が変わりました。ページを更新して確認してください。" : "着金確認を記録できませんでした。");
        return;
      }
      router.refresh();
    } catch {
      setError("着金確認を記録できませんでした。");
    } finally {
      setPending(false);
    }
  }

  return <form onSubmit={confirm} className="mt-3 flex flex-wrap items-end gap-3 border-t border-line pt-3 text-body">
    <label className="text-label grid gap-1 ">着金日
      <input name="arrivedOn" type="date" required className="rounded-lg border border-line-strong px-2 py-1.5" />
    </label>
    <label className="text-label grid min-w-44 gap-1 ">照合記録の参照番号
      <input name="evidenceReference" required maxLength={500} className="rounded-lg border border-line-strong px-2 py-1.5" />
    </label>
    <button type="submit" disabled={pending} className="text-action rounded-full border border-line-strong px-4 py-1.5  disabled:opacity-50">
      {pending ? "記録中…" : "着金確認を記録"}
    </button>
    {error ? <p role="alert" className="w-full text-warn">{error}</p> : null}
  </form>;
}
