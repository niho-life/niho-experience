import { articleAuthorityFailure, articleAuthorityJson, exactFields, loadArticleAuthority, providerId, readArticleAuthorityBody, writerId } from "@/lib/article-authority/server";

export const dynamic = "force-dynamic";

/**
 * The owner's ID is `ownerNihoUserId` in the contract NIHO calls with (niho-app `checkOwner`). #771 renamed it to `ownerHostAccountId` with the
 * columns, which made every NIHO call a 400 and the host's 記事連携 unreadable (#868). Both names are taken, one at a time: the lookup matches a
 * NIHO user ID and a host account ID alike, so the value is checked the same way. Any other shape stays a 400.
 */
function ownerField(body: Record<string, unknown>): "ownerNihoUserId" | "ownerHostAccountId" {
  const owner = "ownerNihoUserId" in body ? "ownerNihoUserId" : "ownerHostAccountId";
  exactFields(body, ["providerId", owner]);
  return owner;
}

export async function POST(request: Request): Promise<Response> {
  const loaded = await loadArticleAuthority(request);
  if (!loaded.ok) return loaded.response;
  try {
    const body = await readArticleAuthorityBody(request);
    const owner = ownerField(body);
    const providerName = await loaded.dependencies.repository.providerNameForOwner(providerId(body.providerId), writerId(body[owner]));
    return providerName === null ? articleAuthorityJson({ error: "not_found" }, 404) : articleAuthorityJson({ version: 1, providerName });
  } catch (error) { return articleAuthorityFailure(error); }
}
