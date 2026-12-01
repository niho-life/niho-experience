/** 売り方の条件の箇条書き（`sales-plan-terms.ts` の文）。同意のすぐ上に出す。どの画面でも同じ見た目・同じ文。 */
export function SalesPlanTermList({ lines }: { readonly lines: readonly string[] }) {
  return <ul className="list-disc space-y-1 pl-5 text-body" data-sales-plan-terms>
    {lines.map((line) => <li key={line}>{line}</li>)}
  </ul>;
}
