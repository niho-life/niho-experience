/**
 * Static SQL shared by every anonymous Experience publication reader. Keep user input in query
 * parameters: these fragments contain table and column names only.
 *
 * These are PAGE readers (#705): a page is public from the state's current_publication_id, whether or not bookings are
 * open. Whether it can be booked is `booking_available` (the state's booking_publication_id names this very version);
 * nothing here may be used to admit a booking.
 */
export const VISIBLE_PUBLICATION_COLUMNS = `
  p.id AS publication_id,p.provider_id,p.product_id,p.draft_version,p.publisher_kind,
  p.slug,p.public_title,p.content,p.currency,p.unit_amount,
  -- The legal seller is shown only while bookings are open on this very version (#705); a page without bookings has none.
  CASE WHEN s.booking_publication_id=p.id AND product.status='PUBLISHED' THEN p.seller_display_name END AS seller_display_name,
  -- Actually taking bookings: this CTE already excludes a stopped, suspended or restart-required listing.
  (s.booking_publication_id=p.id AND product.status='PUBLISHED') AS booking_available,
  p.published_at,s.first_published_at,
  (SELECT jsonb_build_object(
      'contentFingerprint',audit.content_fingerprint,
      'japaneseFingerprint',audit.japanese_fingerprint,
      'englishFingerprint',audit.english_fingerprint
    )
     FROM admin_proxy_publication_audit_events audit
    WHERE audit.publication_id=p.id AND audit.provider_id=p.provider_id AND audit.product_id=p.product_id
      AND audit.draft_version=p.draft_version AND audit.actor_id=p.published_by_admin_actor_id
  ) AS admin_proxy_review`;

/**
 * The host is not closed (#942): a closed host shows nothing on the public site, whatever its rows still say. Closing already takes each
 * thing down; this is the second guard, for every public reader of something a host owns. `providerId` is a column reference, never input.
 */
export function providerOpenSql(providerId: string): string {
  return `NOT EXISTS (SELECT 1 FROM experience_providers closed_provider
          WHERE closed_provider.id=${providerId} AND closed_provider.closed_at IS NOT NULL)`;
}

/**
 * The conditions under which a product's current publication is a public page: not self-stopped, not suspended by operations, no
 * restart required of the owner, not archived, its host not closed, and all its media ready. One definition for the page readers (the CTE below) and
 * for whoever asks the same question of one product (`productPageFlagsSql`), so "the page is gone" never means two things (#885).
 */
export function visiblePageConditions(alias: { readonly state: string; readonly product: string; readonly publication: string }): string {
  return `${alias.state}.self_stopped_at IS NULL
       AND ${alias.state}.operations_suspended_at IS NULL
       AND ${alias.state}.owner_resume_required=false
       AND ${alias.product}.status<>'ARCHIVED'
       AND ${providerOpenSql(`${alias.state}.provider_id`)}
       AND NOT EXISTS (
         SELECT 1 FROM experience_product_publication_media media
         JOIN experience_product_media_assets asset ON asset.id=media.asset_id
          WHERE media.publication_id=${alias.publication}.id AND asset.state<>'READY'
       )`;
}

export const VISIBLE_PUBLICATIONS_CTE = `
  visible_publications AS (
    SELECT ${VISIBLE_PUBLICATION_COLUMNS}
      FROM experience_product_publication_states s
      JOIN experience_product_publications p ON p.id=s.current_publication_id
      JOIN experience_products product ON product.provider_id=s.provider_id AND product.id=s.product_id
     WHERE ${visiblePageConditions({ state: "s", product: "product", publication: "p" })}
  )`;

/**
 * Two booleans for one product, from the same conditions as the page readers: `page_visible` (its public page opens) and
 * `booking_open` (it also takes bookings, as `booking_available` says). A booking's page and emails use them to link to a page
 * that is there, and to offer other dates only where they can be booked. `providerId` and `productId` are SQL expressions
 * (column references), never user input.
 */
export function productPageFlagsSql(providerId: string, productId: string): string {
  const visible = (extra: string) => `EXISTS (
         SELECT 1 FROM experience_product_publication_states page_state
           JOIN experience_product_publications page_publication ON page_publication.id=page_state.current_publication_id
           JOIN experience_products page_product ON page_product.provider_id=page_state.provider_id AND page_product.id=page_state.product_id
          WHERE page_state.provider_id=${providerId} AND page_state.product_id=${productId}
            AND ${visiblePageConditions({ state: "page_state", product: "page_product", publication: "page_publication" })}${extra}
       )`;
  return `${visible("")} AS page_visible,
              ${visible("\n            AND page_state.booking_publication_id=page_publication.id AND page_product.status='PUBLISHED'")} AS booking_open`;
}

/**
 * Current, historical and draft slugs of a native Experience provider remain reserved (so a same-slug legacy NIHO page
 * cannot become visible again): a provider with a seller profile, a provider with a host account member (it may have no
 * seller yet, #705), and every slug that was ever published here.
 */
export const CLAIMED_PUBLICATION_SLUGS_CTE = `
  claimed_publication_slugs AS (
    SELECT product.slug
      FROM experience_products product
     WHERE EXISTS (SELECT 1 FROM experience_host_seller_profiles seller WHERE seller.provider_id=product.provider_id)
        OR EXISTS (SELECT 1 FROM provider_memberships member
                     JOIN host_accounts account ON account.id=member.member_identity_id
                    WHERE member.provider_id=product.provider_id)
        OR EXISTS (SELECT 1 FROM experience_product_publications ever
                    WHERE ever.provider_id=product.provider_id AND ever.product_id=product.id)
    UNION
    SELECT publication.slug
      FROM experience_product_publications publication
  )`;
