import { nihoSupportSalesRequest } from "@/lib/experience/niho-support-sales-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** `POST /host/api/products/{productId}/niho-support-sales?providerId=`: the OWNER chooses NIHOサポート 15% for a product (#507, staging only). */
export const POST = nihoSupportSalesRequest;
