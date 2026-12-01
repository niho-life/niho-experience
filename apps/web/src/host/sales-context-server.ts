import "server-only";
import { cache } from "react";
import { ManagedExperienceSalesRepository, type ProviderSalesContext } from "@niho-experience/experience-store";
import { experiencePool } from "@/lib/experience/store-server";
import { isHostMock } from "@/lib/host/server";

/**
 * How this provider sells, from the server's own facts (#891 9・10): which sales plans its experiences are on, and whether it is on the
 * earlier contract (NIHOサポート agreed in 設定). Null when it cannot be read (mock mode, no database, an error): callers then show what
 * they showed before, so a host on the earlier contract is never shut out of the agreement by a failed read. One read per request.
 */
export const loadHostSalesContext = cache(async (providerId: string): Promise<ProviderSalesContext | null> => {
  if (isHostMock()) return null;
  const pool = experiencePool();
  if (!pool) return null;
  try {
    return await new ManagedExperienceSalesRepository(pool).salesContext(providerId);
  } catch {
    return null;
  }
});
