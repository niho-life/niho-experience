import { supportPayoutJobResponse } from "@/lib/experience/support-payout-job-http";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  return supportPayoutJobResponse(request);
}
