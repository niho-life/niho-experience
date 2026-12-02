import { describe, expect, it, vi } from "vitest";
import { openReplyLink, parseReplyLink, sendGuestReply, tokenFromFragment } from "./guest-reply";

const TOKEN = "sample-token-".padEnd(43, "x");
const LINK = {
  experienceTitle: "Synthetic tea",
  hostDisplayName: "Sample Seller",
  guestName: "Sample Guest",
  language: "EN",
  messages: [
    { from: "guest", atUtc: "2026-10-31T01:00:00.000Z", body: "Is there a vegetarian option?" },
    { from: "host", atUtc: "2026-10-31T02:00:00.000Z", body: "Yes, we can." },
  ],
  expiresAtUtc: "2026-11-14T02:00:00.000Z",
  hostClosed: false,
};

describe("the reply page's link", () => {
  it("reads the token from the fragment only", () => {
    expect(tokenFromFragment(`#t=${TOKEN}`)).toBe(TOKEN);
    expect(tokenFromFragment(`t=${TOKEN}`)).toBe(TOKEN);
    expect(tokenFromFragment("#t=short")).toBeNull();
    expect(tokenFromFragment("")).toBeNull();
    expect(tokenFromFragment(`#token=${TOKEN}`)).toBeNull();
  });

  it("keeps the conversation only in its closed shape", () => {
    expect(parseReplyLink({ link: LINK })).toEqual(LINK);
    expect(parseReplyLink({ link: { ...LINK, guestEmail: "guest@example.com" } })).toEqual(LINK);
    expect(parseReplyLink({ link: { ...LINK, messages: [{ from: "admin", atUtc: LINK.expiresAtUtc, body: "x" }] } })).toBeNull();
    expect(parseReplyLink({ link: { ...LINK, guestName: "" } })).toBeNull();
    expect(parseReplyLink(null)).toBeNull();
  });

  it("reads whether the host has closed (#942), and refuses anything but a boolean there", () => {
    expect(parseReplyLink({ link: { ...LINK, hostClosed: true } })?.hostClosed).toBe(true);
    const older = Object.fromEntries(Object.entries(LINK).filter(([key]) => key !== "hostClosed"));
    expect(parseReplyLink({ link: older })?.hostClosed).toBe(false);
    expect(parseReplyLink({ link: { ...LINK, hostClosed: "yes" } })).toBeNull();
  });

  it("reads a message to a person (#589): about no experience, written in Japanese; and refuses a language it does not know", () => {
    const person = { ...LINK, experienceTitle: null, language: "JA" };
    expect(parseReplyLink({ link: person })).toEqual(person);
    expect(parseReplyLink({ link: { ...LINK, language: "FR" } })).toBeNull();
    expect(parseReplyLink({ link: { ...LINK, experienceTitle: "" } })).toBeNull();
    expect(parseReplyLink({ link: Object.fromEntries(Object.entries(LINK).filter(([key]) => key !== "language")) })).toBeNull();
  });
});

describe("openReplyLink and sendGuestReply", () => {
  it("post the token in the body to this site with a same-origin referrer policy", async () => {
    const fetchImpl = vi.fn(async () => Response.json({ link: LINK }));
    expect(await openReplyLink(TOKEN, fetchImpl)).toEqual({ kind: "open", link: LINK });
    expect(fetchImpl).toHaveBeenCalledWith("/api/public/questions/reply/open", expect.objectContaining({ method: "POST", body: JSON.stringify({ token: TOKEN }), referrerPolicy: "same-origin", credentials: "omit" }));
  });

  it("read a closed link, a used one, an invalid answer and failures", async () => {
    const answering = (status: number) => async () => new Response(null, { status });
    expect(await openReplyLink(TOKEN, answering(404))).toEqual({ kind: "closed" });
    expect(await openReplyLink(TOKEN, answering(503))).toEqual({ kind: "failed" });
    expect(await openReplyLink(TOKEN, async () => { throw new TypeError("offline"); })).toEqual({ kind: "failed" });
    expect(await sendGuestReply(TOKEN, "Thanks", "sample-key-1", answering(201))).toEqual({ kind: "sent" });
    expect(await sendGuestReply(TOKEN, "Thanks", "sample-key-1", answering(404))).toEqual({ kind: "closed" });
    expect(await sendGuestReply(TOKEN, "Thanks", "sample-key-1", answering(409))).toEqual({ kind: "used" });
    expect(await sendGuestReply(TOKEN, "Thanks", "sample-key-1", answering(422))).toEqual({ kind: "invalid" });
    expect(await sendGuestReply(TOKEN, "Thanks", "sample-key-1", answering(500))).toEqual({ kind: "failed" });
  });
});
