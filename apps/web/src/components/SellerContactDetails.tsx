export type SellerContactDetailsValue = {
  readonly sellerDisplayName: string;
  readonly representativeName: string | null;
  readonly publicAddress: string;
  readonly publicPhone: string;
  readonly publicEmail: string;
};

export function SellerContactDetails({ seller, locale, preview = false }: {
  seller: SellerContactDetailsValue;
  locale: "en" | "ja";
  preview?: boolean;
}) {
  const ja = locale === "ja";
  const rows: [keyof SellerContactDetailsValue, string][] = [
    ["sellerDisplayName", ja ? "販売事業者" : "Seller"],
    ["representativeName", ja ? "運営責任者" : "Responsible person"],
    ["publicAddress", ja ? "所在地" : "Address"],
    ["publicPhone", ja ? "電話番号" : "Phone"],
    ["publicEmail", ja ? "メールアドレス" : "Email"],
  ];

  return <dl className={`${preview ? "mt-2" : "mt-4"} divide-y divide-line`}>
    {rows.map(([field, label]) => {
      const value = seller[field];
      if (value === null) return null;
      return <div key={field} className={preview ? "grid grid-cols-[minmax(6.5rem,2fr)_minmax(0,3fr)] gap-3 py-2" : "grid gap-1 py-3 sm:grid-cols-[180px_1fr]"}>
        <dt className={preview ? "text-meta text-ink" : "text-label text-ink"}>{label}</dt>
        <dd className={preview ? `whitespace-pre-line text-meta [overflow-wrap:anywhere] ${value ? "text-ink" : "text-muted"}` : "whitespace-pre-line break-words text-body"}>
          {preview ? value || "未入力" : field === "publicEmail" ? <a className="underline" href={`mailto:${value}`}>{value}</a> : value}
        </dd>
      </div>;
    })}
  </dl>;
}
