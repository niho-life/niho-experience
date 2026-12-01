import type { AvailabilityReason, BusyInterval, Occurrence, ScheduleRule } from "@niho-experience/experience-domain";

export interface HostCalendarData {
  scope: "MEMBER" | "OPERATOR";
  preview: boolean;
  canEdit: boolean;
  experiences: readonly { id: string; title: string; cover?: string | null }[];
  rules: readonly (ScheduleRule & { experienceId: string; version?: number })[];
  occurrences: readonly (Occurrence & {
    experienceId: string;
    experienceTitle: string;
    availableSeats?: number;
    availabilityReason: AvailabilityReason;
    confirmedSeats?: number;
    heldSeats?: number;
    canReschedule: boolean;
    overrideVersion?: number;
    salesStateVersion?: number;
  })[];
  busyIntervals: readonly BusyInterval[];
  google: {
    connected: boolean;
    canManage: boolean;
    blockingEnabled: boolean;
    /**
     * The busy read as of now (#860): FRESH when it is recent, FAILED when the last read failed, STALE when it has not
     * been read yet or is older than the freshness. It does not depend on which week or month is on screen.
     */
    syncStatus: "FRESH" | "STALE" | "FAILED";
    /** When the busy read last succeeded (UTC). Absent until it has. */
    lastCheckedAt?: string;
    /** Only while FRESH, and only when the view reaches past what is read: the last day read (Japan date). Days after it cannot be booked yet. */
    coveredThrough?: string;
    /** The connection cannot be read: Google took the permission back, or whoever made it is no longer an OWNER. Reconnecting is the way out. */
    needsReconnect?: boolean;
    resourceSettingsEnabled?: boolean;
    resourceBlockingEnabled?: boolean;
  };
}
