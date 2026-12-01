import "server-only";
import { config } from "@/lib/config";
import { checkNihoArticleAuthority } from "@/lib/article-authority/server";
import { articleAuthorityRepository, hostAccountIdentities } from "@/lib/experience/store-server";
import type { WriteProductChoice } from "./client-types";
import type { WriteContext } from "./server";

/** 記事の関連する体験に選べる、公開中の体験（#927：記事の編集画面と、新しい記事の画面が同じものを使う）。 */

export async function writerProducts(actorId: string) {
  if (!config.nihoWriterEnabled || !actorId.startsWith("hst_")) return [];
  const repository = articleAuthorityRepository();
  const nihoUserId = await hostAccountIdentities()?.readNihoUserId({ hostAccountId: actorId });
  if (!repository || !nihoUserId) return [];
  const batchSize = 32;
  const maxProducts = 96;
  let afterSlug: string | undefined;
  const products = [];
  while (products.length < maxProducts) {
    const candidates = await repository.listPublishedCandidates({ limit: batchSize, ...(afterSlug ? { afterSlug } : {}) });
    if (candidates.length === 0) break;
    const providerIds = [...new Set(candidates.map((candidate) => candidate.providerId))];
    const authority = await checkNihoArticleAuthority(nihoUserId, providerIds);
    if (!authority.writer) return [];
    const owners = await repository.activeOwnerIds(authority.links.map((link) => link.providerId));
    const accepted = new Set(authority.links.filter((link) => owners.get(link.providerId)?.has(link.inviterNihoUserId)).map((link) => link.providerId));
    products.push(...candidates.filter((candidate) => accepted.has(candidate.providerId)).map((candidate) => ({
      id: candidate.productId, providerId: candidate.providerId, slug: candidate.slug, publicTitle: candidate.title, status: "PUBLISHED" as const,
    })));
    if (candidates.length < batchSize) break;
    afterSlug = candidates[candidates.length - 1]!.slug;
  }
  return products.slice(0, maxProducts);
}

type Subject = { readonly kind: "WRITER" } | { readonly kind: "PROVIDER"; readonly providerId: string };

/** その持ち主が、関連付けられる公開中の体験。 */
export async function productChoicesFor(context: WriteContext, subject: Subject): Promise<readonly WriteProductChoice[]> {
  const products = subject.kind === "PROVIDER"
    ? await context.products.listProducts({ providerId: subject.providerId, actorId: context.actorId })
    : await writerProducts(context.actorId);
  return products
    .filter((product) => product.status === "PUBLISHED")
    .map((product) => ({ id: product.id, providerId: product.providerId, slug: product.slug, title: product.publicTitle }));
}

/** `?experience=` の体験を、公開中の体験として持っているホスト（このアカウントが OWNER のもの）。見つからなければ null。 */
export async function providerOfExperience(context: WriteContext, slug: string): Promise<string | null> {
  for (const provider of context.ownerProviders) {
    try {
      const products = await context.products.listProducts({ providerId: provider.id, actorId: context.actorId });
      if (products.some((product) => product.slug === slug && product.status === "PUBLISHED")) return provider.id;
    } catch { /* このホストの体験を読めないときは、次のホストを見る */ }
  }
  return null;
}
