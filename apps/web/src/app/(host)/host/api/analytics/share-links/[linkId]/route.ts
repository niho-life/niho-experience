import { deleteShareLinkRequest } from "@/host/analytics-http";

export async function DELETE(request: Request, context: { params: Promise<{ linkId: string }> }) {
  return deleteShareLinkRequest(request, (await context.params).linkId);
}
