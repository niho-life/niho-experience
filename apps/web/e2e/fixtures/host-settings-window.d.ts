export {};

declare global {
  interface Window {
    mountHostGuard: (fingerprint: string) => void;
    mountHostProfile: (options: { editable: boolean; kind: "PERSON" | "BUSINESS" | null; live?: boolean; reviewStatus?: "APPROVED" }) => void;
    mountHostTeam: (providerId: string, invitationsEnabled?: boolean) => void;
  }
}
