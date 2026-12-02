import { createShareLinkRequest } from "@/host/analytics-http";

export function POST(request: Request) {
  return createShareLinkRequest(request);
}
