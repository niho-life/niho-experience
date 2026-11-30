"use client";

import { useEffect, useLayoutEffect, useState, type RefObject } from "react";
import type { HostConversationPerson } from "@/host/types";

const AVATAR_TONES = [
  "bg-[#fbe4d3] text-[#71350f]",
  "bg-[#dde9f4] text-[#244b70]",
  "bg-[#f7e0e5] text-[#793044]",
  "bg-[#e9e2f3] text-[#513b70]",
  "bg-[#f6eac2] text-[#604806]",
  "bg-[#dcedea] text-[#194f46]",
] as const;

function hashName(name: string): number {
  let hash = 0;
  for (const character of Array.from(name)) hash = (hash * 31 + (character.codePointAt(0) ?? 0)) >>> 0;
  return hash;
}

function initialOf(name: string): string {
  return Array.from(name.trim())[0]?.toLocaleUpperCase() ?? "?";
}

export function honorificName(name: string): string {
  return /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u.test(name) ? `${name}さん` : `${name} さん`;
}

export function MessageAvatar({ person, name, className = "size-10 text-meta" }: { person?: HostConversationPerson | null; name?: string; className?: string }) {
  const displayName = person?.name || name || "?";
  const [failedPhoto, setFailedPhoto] = useState<string>();
  const photo = person?.photoUrl;
  if (photo && photo !== failedPhoto) {
    // Profile photos are already selected for this host-only response. Their origins are not fixed at build time.
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={photo} onError={() => setFailedPhoto(photo)} alt="" referrerPolicy="no-referrer" className={`shrink-0 rounded-full object-cover ${className}`.trim()} />;
  }
  return (
    <span aria-hidden="true" className={["text-label", (`grid shrink-0 place-items-center rounded-full  ${AVATAR_TONES[hashName(displayName) % AVATAR_TONES.length]} ${className}`.trim())].filter(Boolean).join(" ")}>
      {initialOf(displayName)}
    </span>
  );
}

export function ConversationFaces({ guest, host, className = "" }: { guest: HostConversationPerson; host: HostConversationPerson | null; className?: string }) {
  return (
    <span aria-hidden="true" className={`flex shrink-0 items-center ${className}`.trim()}>
      <MessageAvatar person={guest} className="size-10 text-body ring-[2.5px] ring-canvas" />
      {host ? <MessageAvatar person={host} className="-ml-2.5 size-10 text-body ring-[2.5px] ring-canvas" /> : null}
    </span>
  );
}

/** Keeps a thread inside the usable keyboard viewport in iOS Safari/PWA and Android browsers. */
export function useMessageViewport(root: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const element = root.current;
    if (!element) return;
    const viewport = window.visualViewport;
    const update = () => {
      if (window.matchMedia("(min-width: 64rem)").matches) {
        element.style.removeProperty("--message-viewport-height");
        return;
      }
      const top = element.getBoundingClientRect().top;
      const visibleTop = viewport?.offsetTop ?? 0;
      const visibleHeight = viewport?.height ?? window.innerHeight;
      element.style.setProperty("--message-viewport-height", `${Math.max(240, visibleHeight - Math.max(0, top - visibleTop))}px`);
    };
    update();
    viewport?.addEventListener("resize", update);
    viewport?.addEventListener("scroll", update);
    window.addEventListener("orientationchange", update);
    return () => {
      viewport?.removeEventListener("resize", update);
      viewport?.removeEventListener("scroll", update);
      window.removeEventListener("orientationchange", update);
      element.style.removeProperty("--message-viewport-height");
    };
  }, [root]);
}

export function useAutosizeTextarea(ref: RefObject<HTMLTextAreaElement | null>, value: string, maximum = 148) {
  useLayoutEffect(() => {
    const field = ref.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.height = `${Math.min(maximum, Math.max(47, field.scrollHeight))}px`;
  }, [maximum, ref, value]);
}

/** Scrolls the latest message into view initially and again when the usable keyboard viewport changes. */
export function useLatestMessage(feed: RefObject<HTMLElement | null>, dependency: unknown) {
  useEffect(() => {
    const element = feed.current;
    if (!element) return;
    const move = () => element.scrollTo({ top: element.scrollHeight, behavior: "instant" });
    const frame = requestAnimationFrame(move);
    const viewport = window.visualViewport;
    viewport?.addEventListener("resize", move);
    return () => {
      cancelAnimationFrame(frame);
      viewport?.removeEventListener("resize", move);
    };
  }, [dependency, feed]);
}
