"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function AdminSupportPayoutCalculate({ providerId, payoutMonth }: { readonly providerId: string; readonly payoutMonth: string }) {
  const router = useRouter();
  const [state, setState] = useState<"idle" | "saving" | "failed">("idle");
  const calculate = async () => {
    setState("saving");
    try {
      const response = await fetch("/admin/api/support-payout-statements/calculate", {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ providerId, payoutMonth }),
      });
      if (!response.ok) throw new Error("calculate failed");
      setState("idle");
      router.refresh();
    } catch { setState("failed"); }
  };
  return <div className="mt-2 flex flex-wrap items-center gap-2">
    <button type="button" disabled={state === "saving"} onClick={() => void calculate()} className="rounded-full border border-line-strong px-3 py-1.5 text-sm font-extrabold disabled:opacity-50">
      {state === "saving" ? "再計算中…" : "このホストを再計算"}
    </button>
    {state === "failed" ? <span role="alert" className="text-sm text-warn">再計算できませんでした。開催終了・権限・DB状態を確認してください。</span> : null}
  </div>;
}
