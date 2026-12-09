/**
 * QueueCharts — SVG portfolio & queue analytics charts for the Officer Workbench.
 */

export interface QueueAnalytics {
  by_version: { version: string; count: number }[]
  by_status: { status: string; count: number }[]
  by_decision: { decision: string; count: number }[]
  risk_histogram: { bucket: string; count: number }[]
}

const DECISION_COLORS: Record<string, string> = {
  APPROVED: '#10B981',
  REFERRED: '#F59E0B',
  DECLINED: '#F43F5E',
}

export function QueueCharts({ data }: { data: QueueAnalytics }) {
  const maxVer = Math.max(1, ...data.by_version.map((d) => d.count))
  const maxHist = Math.max(1, ...data.risk_histogram.map((d) => d.count))
  const totalDecisions = Math.max(1, data.by_decision.reduce((acc, d) => acc + d.count, 0))

  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
      {/* Chart 1: Applications by Version */}
      <div className="bg-[#0B102B] rounded-xl border border-[#1B268E]/60 p-4">
        <h3 className="text-xs font-bold uppercase tracking-wide text-[#B2B5CA] mb-1">
          Applications by Version
        </h3>
        <p className="text-[11px] text-[#646BA2] mb-3">Current immutable version count</p>
        <svg viewBox="0 0 240 125" className="w-full h-32" role="img" aria-label="Applications by version chart">
          {[0, 0.5, 1].map((t) => {
            const y = 95 - t * 75
            return (
              <line key={t} x1="25" x2="230" y1={y} y2={y} stroke="#1B268E" strokeOpacity="0.5" strokeDasharray="3 3" />
            )
          })}
          {data.by_version.map((d, i) => {
            const barW = 42
            const x = 42 + i * 64
            const h = Math.max(4, (d.count / maxVer) * 75)
            const y = 95 - h
            return (
              <g key={d.version}>
                <rect x={x} y={y} width={barW} height={h} rx="4" fill="#0D17E7" />
                <text x={x + barW / 2} y={y - 5} textAnchor="middle" fontSize="11" fontWeight="700" fill="#F5F6FC">
                  {d.count}
                </text>
                <text x={x + barW / 2} y={113} textAnchor="middle" fontSize="11" fontWeight="600" fill="#B2B5CA">
                  {d.version}
                </text>
              </g>
            )
          })}
        </svg>
      </div>

      {/* Chart 2: Scored Risk Probability Histogram */}
      <div className="bg-[#0B102B] rounded-xl border border-[#1B268E]/60 p-4">
        <h3 className="text-xs font-bold uppercase tracking-wide text-[#B2B5CA] mb-1">
          Risk Score Distribution
        </h3>
        <p className="text-[11px] text-[#646BA2] mb-3">
          Scored cases (threshold = 11.98%)
        </p>
        <svg viewBox="0 0 240 125" className="w-full h-32" role="img" aria-label="Risk distribution histogram">
          {[0, 0.5, 1].map((t) => {
            const y = 95 - t * 75
            return (
              <line key={t} x1="15" x2="230" y1={y} y2={y} stroke="#1B268E" strokeOpacity="0.5" strokeDasharray="3 3" />
            )
          })}
          {/* Threshold divider between 5-12% and 12-25% */}
          <line x1="125" x2="125" y1="12" y2="98" stroke="#F43F5E" strokeWidth="1.5" strokeDasharray="3 2" />
          {data.risk_histogram.map((d, i) => {
            const barW = 36
            const x = 22 + i * 52
            const h = Math.max(3, (d.count / maxHist) * 75)
            const y = 95 - h
            const highRiskBucket = i >= 2
            return (
              <g key={d.bucket}>
                <rect
                  x={x}
                  y={y}
                  width={barW}
                  height={h}
                  rx="4"
                  fill={highRiskBucket ? '#F43F5E' : '#10B981'}
                  opacity={0.9}
                />
                <text x={x + barW / 2} y={y - 5} textAnchor="middle" fontSize="10" fontWeight="700" fill="#F5F6FC">
                  {d.count}
                </text>
                <text x={x + barW / 2} y={113} textAnchor="middle" fontSize="9.5" fontWeight="600" fill="#B2B5CA">
                  {d.bucket}
                </text>
              </g>
            )
          })}
        </svg>
      </div>

      {/* Chart 3: Recorded Decisions Breakdown */}
      <div className="bg-[#0B102B] rounded-xl border border-[#1B268E]/60 p-4 flex flex-col justify-between">
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wide text-[#B2B5CA] mb-1">
            Recorded Officer Outcomes
          </h3>
          <p className="text-[11px] text-[#646BA2] mb-3">
            Completed human decisions
          </p>
        </div>
        {data.by_decision.length === 0 ? (
          <p className="text-xs text-[#646BA2] py-6 text-center">No outcomes recorded yet.</p>
        ) : (
          <div className="space-y-2.5 my-auto">
            {data.by_decision.map((d) => {
              const pct = Math.round((d.count / totalDecisions) * 100)
              const color = DECISION_COLORS[d.decision] ?? '#0D17E7'
              return (
                <div key={d.decision} className="space-y-1">
                  <div className="flex justify-between text-xs font-semibold">
                    <span className="text-[#F5F6FC]">{d.decision}</span>
                    <span className="font-mono text-[#B2B5CA]">
                      {d.count} ({pct}%)
                    </span>
                  </div>
                  <div className="h-2.5 bg-[#050610] border border-[#1B268E]/40 rounded-full overflow-hidden">
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${Math.max(4, pct)}%`, backgroundColor: color }}
                    />
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
