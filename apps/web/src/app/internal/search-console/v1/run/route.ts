import { searchConsoleJobResponse } from "@/lib/experience/search-console-job";

export const dynamic = "force-dynamic";

/** Cloud Scheduler's daily trigger for the Search Console import (#950). Only POST is exported; other methods get 405. */
export async function POST(request: Request): Promise<Response> {
  return searchConsoleJobResponse(request);
}
