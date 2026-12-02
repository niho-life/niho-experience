import type { CounterpartResponse } from "./api";
import type { CounterpartFailureCode, CounterpartMode } from "./counterpart-words";

export type CounterpartAttempt = { readonly mode: CounterpartMode; readonly id: string };
export type CounterpartRun = { readonly kind: "opened"; readonly articleId: string } | { readonly kind: "failed"; readonly code: CounterpartFailureCode };

/**
 * 「作る」を1回押したときの流れ（#928）：先にこの記事の入力を保存し（できなければ何も作らない）、同じ種類の「作る」は、押し直しても同じ ID で送る
 * （結果が分からない失敗のあと、もう一度押しても1本。サーバーは同じ ID の再送に、作り終えた記事を返す）。種類を替えたら、新しい ID。
 * 画面の外に出した、考えるだけの部分（画面は、結果の言葉と動きだけを持つ）。
 */
export async function runCounterpart(deps: {
  readonly sourceId: string;
  readonly mode: CounterpartMode;
  readonly beforeCreate: () => Promise<boolean>;
  readonly attempt: { current: CounterpartAttempt | null };
  readonly create: (articleId: string, input: CounterpartAttempt) => Promise<CounterpartResponse>;
  readonly newId?: () => string;
}): Promise<CounterpartRun> {
  if (!(await deps.beforeCreate())) return { kind: "failed", code: "unsaved" };
  if (deps.attempt.current?.mode !== deps.mode) deps.attempt.current = { mode: deps.mode, id: (deps.newId ?? (() => crypto.randomUUID()))() };
  const result = await deps.create(deps.sourceId, deps.attempt.current);
  return result.ok ? { kind: "opened", articleId: result.guide.id } : { kind: "failed", code: result.code };
}
