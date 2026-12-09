/**
 * VersionHistoryPanel — displays immutable application_data_versions rows in dark-navy UI.
 */
import { useState } from 'react'
import type { ApplicationVersion } from '../types'

interface Props {
  versions: ApplicationVersion[]
}

function diffFields(current: Record<string, unknown>, prev?: Record<string, unknown>) {
  if (!prev) return []
  const keys = Array.from(new Set([...Object.keys(current), ...Object.keys(prev)]))
  return keys
    .filter((k) => JSON.stringify(current[k]) !== JSON.stringify(prev[k]))
    .map((k) => ({ field: k, from: prev[k], to: current[k] }))
}

export function VersionHistoryPanel({ versions }: Props) {
  const [expandedVer, setExpandedVer] = useState<number | null>(null)

  if (versions.length === 0) return null

  return (
    <div className="bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-5 space-y-3">
      <div className="flex justify-between items-center">
        <h2 className="text-sm font-bold text-[#F5F6FC]">
          Policy / System Record History ({versions.length})
        </h2>
        <span className="text-xs text-[#646BA2]">Append-only immutable audit snapshots</span>
      </div>

      <div className="space-y-2.5">
        {versions.map((v, idx) => {
          const prev = versions[idx + 1]
          const changes = diffFields(v.data, prev?.data)
          const isOpen = expandedVer === v.version_no

          return (
            <div key={v.version_no} className="rounded-xl border border-[#1B268E]/40 p-3 bg-[#050610]/70 space-y-1.5">
              <div className="flex flex-wrap justify-between items-center gap-2">
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded-full bg-[#131C58] text-[#B2B5CA] text-xs font-semibold">
                    v{v.version_no}
                  </span>
                  <span className="text-xs font-medium text-[#F5F6FC]">{v.reason}</span>
                  {v.created_by_role && (
                    <span className="text-[11px] text-[#646BA2]">by {v.created_by_role}</span>
                  )}
                </div>
                <div className="flex items-center gap-3 text-xs text-[#646BA2]">
                  <span className="font-mono">{v.feature_schema_version}</span>
                  <span>{new Date(v.created_at).toLocaleString()}</span>
                  <button
                    type="button"
                    onClick={() => setExpandedVer(isOpen ? null : v.version_no)}
                    className="text-[#3B5BFD] hover:underline font-medium"
                  >
                    {isOpen ? 'Hide snapshot' : 'View snapshot'}
                  </button>
                </div>
              </div>

              {changes.length > 0 && (
                <div className="text-xs text-amber-200 bg-amber-950/40 border border-amber-700/40 rounded-lg px-2.5 py-1.5 space-y-0.5">
                  <p className="font-medium">Changed from v{prev.version_no}:</p>
                  {changes.map((c) => (
                    <p key={c.field} className="font-mono text-[11px]">
                      {c.field}: {String(c.from)} → <strong>{String(c.to)}</strong>
                    </p>
                  ))}
                </div>
              )}

              {isOpen && (
                <div className="rounded-lg bg-[#0B102B] border border-[#1B268E]/40 p-3 text-xs font-mono overflow-auto max-h-56">
                  {Object.entries(v.data).map(([k, val]) => (
                    <div key={k} className="flex gap-2">
                      <span className="text-[#646BA2] w-56 shrink-0">{k}:</span>
                      <span className="text-[#F5F6FC]">{String(val)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
