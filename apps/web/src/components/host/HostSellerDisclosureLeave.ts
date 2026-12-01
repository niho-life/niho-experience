import type { HostLeaveMode } from "./HostLeaveGuard";

/**
 * What leaving the seller screen puts at risk (#844, with #789): a save in flight (stay until it answers), a save whose answer is unknown
 * (the same body can still be re-sent, so leaving needs the choice), or typed text that is not saved. The first that applies wins.
 */
export function sellerLeaveMode(state: { busy: boolean; pending: boolean; dirty: boolean }): HostLeaveMode {
  if (state.busy) return "saving";
  if (state.pending) return "unknown";
  return state.dirty ? "dirty" : null;
}
