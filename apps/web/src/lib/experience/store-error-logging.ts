import "server-only";

const SAFE_NAME = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;
const POSTGRES_SQLSTATE = /^[0-9A-Z]{5}$/;

export type ExperienceReadOperation = "pool_idle_client" | "migration_ledger_check" | "guest_questions_load" | "guest_reviews_load" | "host_closure_check";

/** Logs only a stable operation label, exception name, and PostgreSQL SQLSTATE. Never log the message or query. */
export function logExperienceReadFailure(operation: ExperienceReadOperation, error: unknown): void {
  const record = error && typeof error === "object" ? error as { name?: unknown; code?: unknown } : {};
  const rawName = typeof record.name === "string" ? record.name : "Error";
  const rawCode = typeof record.code === "string" && POSTGRES_SQLSTATE.test(record.code) ? record.code : undefined;
  const fields = {
    event: "experience_read_failed",
    operation,
    name: SAFE_NAME.test(rawName) ? rawName : "Error",
    ...(rawCode ? { code: rawCode } : {}),
  };
  console.error(JSON.stringify(fields));
}
