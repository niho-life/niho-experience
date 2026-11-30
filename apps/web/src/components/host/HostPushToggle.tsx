"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { hostFetch } from "@/lib/host/client-session";
import { hostPushAvailability, type HostPushAvailability } from "@/lib/host/pwa";
import { hostPushEnableFailureDetails, hostPushEnableFailureNotice, type HostPushEnableFailureStage } from "@/lib/host/push/enable-diagnostics";
import { HOST_APP_SCOPE } from "@/lib/host/routes";
import { useStandaloneDisplay } from "./HostAppWindow";
import { consoleButtonClass } from "./host-ui";

const noSubscription = () => () => {};
const READY_TIMEOUT_MS = 10_000;

const UNAVAILABLE_TEXT: Record<Exclude<HostPushAvailability, "available">, string> = {
  unsupported: "このブラウザでは通知を受け取れません。",
  "ios-install": "ホーム画面に追加すると使えます。",
  denied: "通知が許可されていません。ブラウザーのサイト設定から許可してください。",
};

function hasPush(): boolean {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

/** The browser's applicationServerKey from the server's base64url public key. */
function serverKey(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
}

function sameKey(current: ArrayBuffer | null | undefined, wanted: Uint8Array): boolean {
  if (!current || current.byteLength !== wanted.length) return false;
  const bytes = new Uint8Array(current);
  return bytes.every((byte, index) => byte === wanted[index]);
}

/** This device's subscription, if the console's worker is registered. */
async function currentSubscription(): Promise<PushSubscription | null> {
  const registration = await navigator.serviceWorker.getRegistration(HOST_APP_SCOPE);
  return registration ? registration.pushManager.getSubscription() : null;
}

function readyWorker(): Promise<ServiceWorkerRegistration> {
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("service worker not ready")), READY_TIMEOUT_MS)),
  ]);
}

const json = (method: "POST" | "DELETE", body: unknown): RequestInit => ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/**
 * 設定 › この端末 › 通知 (#177 P2): push on this device, next to the email NIHO already sends.
 * Permission is asked only from the button (iOS: only inside the app). On load the server is asked
 * whether this device is still the host's, so a logout or a revoked connection elsewhere shows as off.
 */
export function HostPushToggle({ labelId, vapidPublicKey }: { labelId: string; vapidPublicKey: string }) {
  const standalone = useStandaloneDisplay();
  const hydrated = useSyncExternalStore(noSubscription, () => true, () => false);
  const [state, setState] = useState<"checking" | "off" | "on" | "unknown">("checking");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const availability = hydrated
    ? hostPushAvailability({
        standalone,
        hasPush: hasPush(),
        permission: "Notification" in window ? Notification.permission : null,
        userAgent: navigator.userAgent,
        platform: navigator.platform,
        maxTouchPoints: navigator.maxTouchPoints,
      })
    : null;

  useEffect(() => {
    if (availability !== "available") return;
    let stopped = false;
    const check = async (): Promise<{ on: boolean; keyChanged: boolean }> => {
      const subscription = await currentSubscription();
      if (!subscription) return { on: false, keyChanged: false };
      if (!sameKey(subscription.options.applicationServerKey, serverKey(vapidPublicKey))) {
        return { on: false, keyChanged: true };
      }
      const response = await hostFetch("push-subscriptions/status", json("POST", { endpoint: subscription.endpoint }));
      if (!response.ok) throw new Error("status unavailable");
      const body = (await response.json()) as { subscribed?: unknown };
      if (typeof body.subscribed !== "boolean") throw new Error("invalid status");
      return { on: body.subscribed, keyChanged: false };
    };
    check()
      .then(({ on, keyChanged }) => {
        if (stopped) return;
        setState(on ? "on" : "off");
        if (keyChanged) setNotice("通知の鍵が更新されました。もう一度オンにしてください。");
      })
      .catch(() => {
        if (stopped) return;
        setState("unknown");
        setNotice("通知の状態を確認できません。通信を確認してページを再読み込みしてください。");
      });
    return () => {
      stopped = true;
    };
  }, [availability, vapidPublicKey]);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setNotice("");
    try {
      await work();
    } finally {
      setBusy(false);
    }
  };

  const turnOn = () =>
    run(async () => {
      let stage: HostPushEnableFailureStage = "permission";
      let httpStatus: number | undefined;
      let httpErrorCode: unknown;
      try {
        // First, inside the tap: iOS asks only from a user gesture.
        const permission = await Notification.requestPermission();
        if (permission !== "granted") {
          if (permission === "denied") {
            setState("unknown");
            return;
          }
          if (permission === "default") {
            setNotice("通知を許可すると、この端末に届きます。");
            return;
          }
          throw new Error("permission unavailable");
        }
        stage = "service-worker";
        const registration = await readyWorker();
        stage = "application-key";
        const key = serverKey(vapidPublicKey);
        stage = "subscription-read";
        let subscription = await registration.pushManager.getSubscription();
        if (subscription && !sameKey(subscription.options.applicationServerKey, key)) {
          stage = "subscription-reset";
          if (!(await subscription.unsubscribe())) throw new Error("old subscription not removed");
          subscription = null;
        }
        if (!subscription) {
          stage = "subscription-create";
          subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
        }
        stage = "subscription-save";
        const response = await hostFetch("push-subscriptions", json("POST", subscription.toJSON()));
        if (!response.ok) {
          httpStatus = response.status;
          const body: unknown = await response.clone().json().catch(() => null);
          httpErrorCode = typeof body === "object" && body !== null && "error" in body ? body.error : undefined;
          await subscription.unsubscribe().catch(() => false);
          throw new Error("not saved");
        }
        setState("on");
      } catch (error) {
        console.warn("[host-push] enable failed", hostPushEnableFailureDetails(stage, error, httpStatus, httpErrorCode));
        setNotice(hostPushEnableFailureNotice(stage));
      }
    });

  const turnOff = () =>
    run(async () => {
      try {
        const subscription = await currentSubscription();
        if (subscription) {
          const { endpoint } = subscription;
          const unsubscribed = await subscription.unsubscribe().catch(() => false);
          // The server row would also go when the push service answers 410; this is sooner.
          const response = await hostFetch("push-subscriptions", json("DELETE", { endpoint })).catch(() => null);
          if (!unsubscribed && !response?.ok) throw new Error("subscription still active");
        }
        setState("off");
      } catch {
        setNotice("通知を止められませんでした。もう一度お試しください。");
      }
    });

  const sendTest = () =>
    run(async () => {
      try {
        const subscription = await currentSubscription();
        if (!subscription) {
          setState("off");
          return;
        }
        const response = await hostFetch("push-subscriptions/test", json("POST", { endpoint: subscription.endpoint }));
        if (response.ok) {
          const body = (await response.json()) as { preview?: unknown };
          setNotice(body.preview === true ? "プレビューでは通知を送りません。" : "テスト通知を送りました。");
        } else if (response.status === 429) {
          setNotice("少し待ってから、もう一度お試しください。");
        } else if (response.status === 404 || response.status === 410) {
          setState("off");
          setNotice("この端末の通知は止まっています。もう一度オンにしてください。");
        } else {
          setNotice("テスト通知を送れませんでした。時間をおいてもう一度お試しください。");
        }
      } catch {
        setNotice("テスト通知を送れませんでした。時間をおいてもう一度お試しください。");
      }
    });

  let content = null;
  if (availability && availability !== "available") content = <p className="text-ink-soft">{UNAVAILABLE_TEXT[availability]}</p>;
  else if (availability === "available" && state === "unknown") content = <span>通知の状態を確認できません。</span>;
  else if (availability === "available" && (state === "off" || state === "on")) {
    const checked = state === "on";
    content = (
      <>
        <button type="button" role="switch" aria-checked={checked} aria-labelledby={labelId} disabled={busy}
          onClick={() => void (checked ? turnOff() : turnOn())}
          className="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border border-line-strong bg-line p-0.5 transition-colors aria-checked:border-moss aria-checked:bg-moss disabled:opacity-50">
          <span aria-hidden className={`size-[18px] rounded-full bg-canvas shadow-sm transition-transform ${checked ? "translate-x-[18px]" : ""}`} />
        </button>
        {checked ? <button type="button" className={consoleButtonClass("secondary", "sm")} disabled={busy} onClick={() => void sendTest()}>
          テスト通知を送る
        </button> : null}
      </>
    );
  }

  return (
    <div className="space-y-1.5">
      <div role="group" aria-labelledby={labelId} aria-busy={busy || (availability === "available" && state === "checking")} className="flex min-h-10 flex-wrap items-center gap-2.5">
        {content}
      </div>
      <p role="status" className="text-[0.8125rem] text-ink-soft empty:hidden">
        {notice}
      </p>
      <p className="text-xs leading-normal text-muted">届く通知の種類はホストの「通知設定」に従います。ロック画面には体験名・日時・人数だけを表示します。</p>
    </div>
  );
}
