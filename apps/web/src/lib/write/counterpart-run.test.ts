import { describe, expect, it, vi } from "vitest";
import type { CounterpartResponse } from "./api";
import { runCounterpart, type CounterpartAttempt } from "./counterpart-run";

const ok = (id: string): CounterpartResponse => ({ ok: true, guide: { id } as never, created: true, translated: true });
const ids = () => { let n = 0; return () => `id-${(n += 1)}`; };

describe("「作る」を押したときの流れ（#928）", () => {
  it("先に保存し、できなければ何も送らない。できれば、作った記事を開く", async () => {
    const create = vi.fn(async () => ok("new-article"));
    const attempt: { current: CounterpartAttempt | null } = { current: null };
    expect(await runCounterpart({ sourceId: "src", mode: "TRANSLATE", beforeCreate: async () => false, attempt, create, newId: ids() })).toEqual({ kind: "failed", code: "unsaved" });
    expect(create).not.toHaveBeenCalled();
    expect(attempt.current).toBeNull();
    expect(await runCounterpart({ sourceId: "src", mode: "TRANSLATE", beforeCreate: async () => true, attempt, create, newId: ids() })).toEqual({ kind: "opened", articleId: "new-article" });
    expect(create).toHaveBeenCalledWith("src", { mode: "TRANSLATE", id: "id-1" });
  });

  it("同じ種類を押し直しても同じ ID（二重に押しても、結果が分からなくても1本）。種類を替えたら新しい ID", async () => {
    const create = vi.fn<(articleId: string, input: CounterpartAttempt) => Promise<CounterpartResponse>>()
      .mockResolvedValueOnce({ ok: false, status: 0, code: "network" })
      .mockResolvedValueOnce({ ok: false, status: 422, code: "translation_unusable" })
      .mockResolvedValue(ok("made"));
    const attempt: { current: CounterpartAttempt | null } = { current: null };
    const newId = ids();
    const press = (mode: "TRANSLATE" | "EMPTY") => runCounterpart({ sourceId: "src", mode, beforeCreate: async () => true, attempt, create, newId });
    expect(await press("TRANSLATE")).toEqual({ kind: "failed", code: "network" });
    expect(await press("TRANSLATE")).toEqual({ kind: "failed", code: "translation_unusable" });
    expect(await press("EMPTY")).toEqual({ kind: "opened", articleId: "made" });
    expect(create.mock.calls.map(([, input]) => [input.mode, input.id])).toEqual([["TRANSLATE", "id-1"], ["TRANSLATE", "id-1"], ["EMPTY", "id-2"]]);
    // Two quick presses of the same kind: the same ID both times.
    const again: { current: CounterpartAttempt | null } = { current: null };
    const quick = vi.fn(async () => ok("one"));
    await Promise.all([1, 2].map(() => runCounterpart({ sourceId: "src", mode: "EMPTY", beforeCreate: async () => true, attempt: again, create: quick, newId: ids() })));
    expect(quick.mock.calls.map((call) => (call as unknown as [string, CounterpartAttempt])[1].id)).toHaveLength(2);
    expect(new Set(quick.mock.calls.map((call) => (call as unknown as [string, CounterpartAttempt])[1].id)).size).toBe(1);
  });
});
