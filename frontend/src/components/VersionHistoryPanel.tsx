/**
 * VersionHistoryPanel — displays all immutable application_data_versions rows
 * with timestamps, reasons, schema versions, and field-level diffs from prior versions.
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
    <div className="bg-white rounded-lg border p-5 shadow-sm space-y-3">
      <div className="flex justify-between items-center">
        <h2 className="text-base font-semibold text-gray-800">
          Policy / System Record History ({versions.length})
        </h2>
        <span className="text-xs text-gray-400">Append-only immutable audit snapshots</span>
      </div>

      <div className="space-y-2.5">
        {versions.map((v, idx) => {
          const prev = versions[idx + 1] // versions are ordered newest-first
          const changes = diffFields(v.data, prev?.data)
          const isOpen = expandedVer === v.version_no

          return (
            <div key={v.version_no} className="rounded border border-gray-200 p-3 bg-gray-50 space-y-1.5">
              <div className="flex flex-wrap justify-between items-center gap-2">
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded bg-indigo-100 text-indigo-800 text-xs font-semibold">
                    v{v.version_no}
                  </span>
                  <span className="text-xs font-medium text-gray-800">{v.reason}</span>
                  {v.created_by_role && (
                    <span className="text-[11px] text-gray-500">by {v.created_by_role}</span>
                  )}
                </div>
                <div className="flex items-center gap-3 text-xs text-gray-500">
                  <span className="font-mono">{v.feature_schema_version}</span>
                  <span>{new Date(v.created_at).toLocaleString()}</span>
                  <button
                    type="button"
                    onClick={() => setExpandedVer(isOpen ? null : v.version_no)}
                    className="text-indigo-600 hover:underline font-medium"
                  >
                    {isOpen ? 'Hide snapshot' : 'View snapshot'}
                  </button>
                </div>
              </div>

              {changes.length > 0 && (
                <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-2.5 py-1.5 space-y-0.5">
                  <p className="font-medium">Changed from v{prev.version_no}:</p>
                  {changes.map((c) => (
                    <p key={c.field} className="font-mono text-[11px]">
                      {c.field}: {String(c.from)} → <strong>{String(c.to)}</strong>
                    </p>
                  ))}
                </div>
              )}

              {isOpen && (
                <div className="rounded bg-white border p-3 text-xs font-mono overflow-auto max-h-56">
                  {Object.entries(v.data).map(([k, val]) => (
                    <div key={k} className="flex gap-2">
                      <span className="text-gray-500 w-56 shrink-0">{k}:</span>
                      <span className="text-gray-800">{String(val)}</span>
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
