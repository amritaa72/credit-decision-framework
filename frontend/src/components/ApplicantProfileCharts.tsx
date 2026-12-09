/**
 * ApplicantProfileCharts — Step 1 raw financial profile graphs (NO model output).
 * Computed strictly from submitted application fields to preserve L04 two-step reveal.
 */

interface Props {
  data: Record<string, unknown>
}

export function ApplicantProfileCharts({ data }: Props) {
  const credit = Number(data.AMT_CREDIT ?? 0)
  const income = Number(data.AMT_INCOME_TOTAL ?? 0)
  const annuity = Number(data.AMT_ANNUITY ?? 0)
  const goods = Number(data.AMT_GOODS_PRICE ?? 0)

  const maxAmt = Math.max(1, credit, income, goods, annuity)
  const creditIncomeRatio = income > 0 ? credit / income : 0
  const annuityIncomeRatio = income > 0 ? annuity / income : 0
  const creditGoodsRatio = goods > 0 ? credit / goods : 0

  const bars = [
    { label: 'Annual Income', value: income, color: '#10B981' },
    { label: 'Loan Requested', value: credit, color: '#0D17E7' },
    { label: 'Goods Price', value: goods, color: '#38BDF8' },
    { label: 'Annuity / Payment', value: annuity, color: '#F59E0B' },
  ]

  const ratios = [
    {
      label: 'Credit / Annual Income',
      val: creditIncomeRatio,
      display: `${creditIncomeRatio.toFixed(2)}x`,
      pct: Math.min(100, (creditIncomeRatio / 6) * 100),
      warn: creditIncomeRatio > 3.5,
    },
    {
      label: 'Payment / Annual Income',
      val: annuityIncomeRatio,
      display: `${(annuityIncomeRatio * 100).toFixed(1)}%`,
      pct: Math.min(100, (annuityIncomeRatio / 0.5) * 100),
      warn: annuityIncomeRatio > 0.3,
    },
    {
      label: 'Credit / Goods Price',
      val: creditGoodsRatio,
      display: `${creditGoodsRatio.toFixed(2)}x`,
      pct: Math.min(100, (creditGoodsRatio / 1.5) * 100),
      warn: creditGoodsRatio > 1.1,
    },
  ]

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
      {/* Financial Amounts Bar Chart */}
      <div className="bg-[#050610] rounded-lg border border-[#1B268E]/60 p-4 space-y-3">
        <h3 className="text-xs font-bold uppercase tracking-wide text-[#B2B5CA]">
          Declared Financial Amounts (Raw Input)
        </h3>
        <div className="space-y-2.5">
          {bars.map((b) => {
            const pct = (b.value / maxAmt) * 100
            return (
              <div key={b.label} className="space-y-1">
                <div className="flex justify-between text-xs">
                  <span className="font-medium text-[#B2B5CA]">{b.label}</span>
                  <span className="font-mono font-semibold text-[#F5F6FC]">
                    ₹{b.value.toLocaleString()}
                  </span>
                </div>
                <div className="h-3 bg-[#0B102B] border border-[#1B268E]/40 rounded-full overflow-hidden">
                  <div
                    className="h-full rounded-full"
                    style={{ width: `${Math.max(2, pct)}%`, backgroundColor: b.color }}
                  />
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {/* Derived Ratios */}
      <div className="bg-[#050610] rounded-lg border border-[#1B268E]/60 p-4 space-y-3">
        <h3 className="text-xs font-bold uppercase tracking-wide text-[#B2B5CA]">
          Affordability Ratios (Pre-Model)
        </h3>
        <div className="space-y-3">
          {ratios.map((r) => (
            <div key={r.label} className="space-y-1">
              <div className="flex justify-between text-xs">
                <span className="font-medium text-[#B2B5CA]">{r.label}</span>
                <span className={`font-mono font-bold ${r.warn ? 'text-rose-400' : 'text-[#8A94FF]'}`}>
                  {r.display}
                </span>
              </div>
              <div className="h-2.5 bg-[#0B102B] border border-[#1B268E]/40 rounded-full overflow-hidden">
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${Math.max(3, r.pct)}%`,
                    backgroundColor: r.warn ? '#F43F5E' : '#0D17E7',
                  }}
                />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
