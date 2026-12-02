import { travelerMetricsResponse } from "@/lib/traveler-metrics/server";

/** 旅行者の画面のできごとを、人を特定せずに数える受け口（#945、docs/host-analytics.md）。 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  return travelerMetricsResponse(request);
}
