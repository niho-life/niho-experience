import type { HostProviderKind } from "../../src/lib/host/providers";

declare global {
  interface Window {
    mountHostProviderMedia: (providerId: string, providerKind?: HostProviderKind) => void;
  }
}

export {};
