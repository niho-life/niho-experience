import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import type { SupportActor } from "./booking-cancellations.ts";
import { StoreConflictError, StoreNotFoundError, StoreValidationError } from "./errors.ts";
import { isoValue, type DbRow } from "./rows.ts";
import { withTransaction } from "./transaction.ts";

/*
 * NIHO's office side of the threads the host does not handle (#507, migration 0102): the guest's questions and booking messages of products and
 * bookings on NIHOサポート 15% (thread handler OFFICE). The office reads them here and answers them; the host never sees or answers them
 * (guest-questions.ts filters on the handler). A booking's thread is answered with the booking's own support message (GuestBookingMessages.
 * sendSupportMessage); a pre-booking question is answered here. No address is returned: the guest's mail is sent by the mail job.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const REPLY_MAX = 4000;

export interface OfficeThreadSummary {
  readonly threadId: string;
  readonly kind: "QUESTION" | "BOOKING";
  readonly providerId: string;
  readonly productTitle: string | null;
  /** A booking's public ID, to answer it with the booking's support message; null for a pre-booking question. */
  readonly publicBookingId: string | null;
  readonly guestName: string;
  readonly language: "EN" | "JA";
  readonly needsReply: boolean;
  readonly lastMessageAtUtc: string;
}

export interface OfficeThreadMessage {
  readonly id: string;
  readonly author: "GUEST" | "SUPPORT";
  readonly body: string;
  readonly createdAtUtc: string;
}

export interface OfficeThread extends OfficeThreadSummary {
  readonly messages: readonly OfficeThreadMessage[];
}

const THREAD_SQL = `
  SELECT t.id::text AS id, t.provider_id, p.public_title, b.public_booking_id::text AS public_booking_id,
         COALESCE(t.guest_name, g.guest_name, '') AS guest_name, t.guest_language, t.needs_reply, t.last_message_at, t.booking_id IS NOT NULL AS for_booking
    FROM guest_question_threads t
    LEFT JOIN experience_products p ON p.provider_id = t.provider_id AND p.id = t.product_id
    LEFT JOIN bookings b ON b.provider_id = t.provider_id AND b.id = t.booking_id
    LEFT JOIN booking_guests g ON g.provider_id = t.provider_id AND g.booking_id = t.booking_id`;

function summaryOf(row: DbRow): OfficeThreadSummary {
  return {
    threadId: String(row.id), kind: row.for_booking === true ? "BOOKING" : "QUESTION", providerId: String(row.provider_id),
    productTitle: typeof row.public_title === "string" ? row.public_title : null,
    publicBookingId: typeof row.public_booking_id === "string" ? row.public_booking_id : null,
    guestName: String(row.guest_name ?? ""), language: row.guest_language === "JA" ? "JA" : "EN",
    needsReply: row.needs_reply === true, lastMessageAtUtc: isoValue(row, "last_message_at"),
  };
}

export class OfficeThreads {
  readonly #pool: Pool;
  constructor(pool: Pool) { this.#pool = pool; }

  /** The OFFICE threads waiting for an answer, oldest first. */
  async inbox(options: { readonly limit?: number } = {}): Promise<readonly OfficeThreadSummary[]> {
    const limit = options.limit ?? 100;
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw new StoreValidationError("limit must be an integer from 1 to 200.");
    const found = await this.#pool.query<DbRow>(
      `${THREAD_SQL} WHERE t.handler = 'OFFICE' AND t.needs_reply ORDER BY t.last_message_at, t.id LIMIT $1`, [limit],
    );
    return found.rows.map(summaryOf);
  }

  /** One OFFICE thread with its messages, oldest first. A HOST thread is not found here (the office reads the host's threads nowhere in this class). */
  async get(threadId: string): Promise<OfficeThread> {
    if (typeof threadId !== "string" || !UUID.test(threadId)) throw new StoreValidationError("threadId is invalid.");
    const thread = await this.#pool.query<DbRow>(`${THREAD_SQL} WHERE t.id = $1::uuid AND t.handler = 'OFFICE'`, [threadId]);
    if (!thread.rows[0]) throw new StoreNotFoundError("office thread");
    const messages = await this.#pool.query<DbRow>(
      `SELECT id::text AS id, author, body, created_at FROM guest_question_messages
        WHERE provider_id = $1 AND thread_id = $2::uuid AND author IN ('GUEST', 'SUPPORT') ORDER BY created_at, id`,
      [thread.rows[0].provider_id, threadId],
    );
    return {
      ...summaryOf(thread.rows[0]),
      messages: messages.rows.map((row) => ({ id: String(row.id), author: row.author === "SUPPORT" ? "SUPPORT" : "GUEST", body: String(row.body), createdAtUtc: isoValue(row, "created_at") })),
    };
  }

  /**
   * The office answers a pre-booking question of an OFFICE thread (a booking's thread is answered with the booking's support message). The same
   * command with the same words is the same message; with other words, StoreConflictError. Queued for the mail job as the host's replies are.
   */
  async replyToQuestion(actor: SupportActor, threadId: string, input: { readonly commandId: string; readonly message: string }): Promise<{ readonly repeated: boolean }> {
    const adminId = actor?.nihoUserId;
    if (typeof adminId !== "string" || adminId.trim() !== adminId || adminId.length < 1 || adminId.length > 256) throw new StoreValidationError("A verified Admin actor is required.");
    if (typeof threadId !== "string" || !UUID.test(threadId)) throw new StoreValidationError("threadId is invalid.");
    if (typeof input?.commandId !== "string" || !UUID_V4.test(input.commandId)) throw new StoreValidationError("commandId must be a UUID v4.");
    const message = typeof input.message === "string" && !CONTROL.test(input.message) ? input.message.trim() : "";
    if (!message || message.length > REPLY_MAX) throw new StoreValidationError(`message must contain 1-${REPLY_MAX} characters.`);
    return withTransaction(this.#pool, async (client) => {
      const thread = await client.query<DbRow>(
        "SELECT provider_id, booking_id FROM guest_question_threads WHERE id = $1::uuid AND handler = 'OFFICE' FOR NO KEY UPDATE", [threadId],
      );
      const row = thread.rows[0];
      if (!row) throw new StoreNotFoundError("office thread");
      if (row.booking_id !== null) throw new StoreConflictError("A booking's thread is answered with the booking's support message.");
      const providerId = String(row.provider_id);
      const previous = await client.query<DbRow>(
        "SELECT body, author_niho_user_id, thread_id::text AS thread_id FROM guest_question_messages WHERE provider_id = $1 AND command_id = $2::uuid", [providerId, input.commandId],
      );
      if (previous.rows[0]) {
        if (previous.rows[0].body === message && previous.rows[0].author_niho_user_id === adminId && previous.rows[0].thread_id === threadId) return { repeated: true };
        throw new StoreConflictError("The reply command was already used with another request.");
      }
      await client.query(
        `INSERT INTO guest_question_messages (id, provider_id, thread_id, author, source, body, author_niho_user_id, command_id, delivery_status, created_at)
         VALUES ($1::uuid, $2, $3::uuid, 'SUPPORT', 'SUPPORT_CONSOLE', $4, $5, $6::uuid, 'PENDING', clock_timestamp())`,
        [randomUUID(), providerId, threadId, message, adminId, input.commandId],
      );
      await client.query("UPDATE guest_question_threads SET needs_reply = false, last_message_at = clock_timestamp() WHERE provider_id = $1 AND id = $2::uuid", [providerId, threadId]);
      return { repeated: false };
    });
  }
}
