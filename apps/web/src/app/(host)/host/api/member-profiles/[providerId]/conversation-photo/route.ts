import { hostConversationPhotoRequest } from "@/lib/experience/member-profile-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ providerId: string }> }) {
  return hostConversationPhotoRequest(request, (await context.params).providerId);
}
