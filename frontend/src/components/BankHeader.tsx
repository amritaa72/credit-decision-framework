/**
 * BankHeader — HDFC-inspired institutional banking navigation bar.
 * Crimson top accent (#ED1C24) + Navy header (#004C8F) + role-specific links.
 */
import { Link, useNavigate } from 'react-router-dom'
import { authApi } from '../api/client'
import { useAuth } from '../context/AuthContext'

interface Props {
  unreadCount?: number
}

export function BankHeader({ unreadCount = 0 }: Props) {
  const { auth, logout } = useAuth()
  const navigate = useNavigate()

  async function handleLogout() {
    await authApi.logout().catch(() => {})
    logout()
    navigate('/login')
  }

  const homePath = auth?.role === 'officer' ? '/officer' : auth?.role === 'admin' ? '/admin' : '/dashboard'

  return (
    <header className="shadow-sm">
      <div className="h-1 bg-[#ED1C24]" />
      <div className="bg-[#004C8F] text-white">
        <div className="max-w-6xl mx-auto px-6 py-3 flex flex-wrap justify-between items-center gap-4">
          <Link to={homePath} className="flex items-center gap-3 group">
            {/* Geometric banking emblem */}
            <svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true" className="shrink-0">
              <rect width="28" height="28" rx="4" fill="#ED1C24" />
              <rect x="6" y="6" width="6" height="6" fill="#FFFFFF" />
              <rect x="16" y="6" width="6" height="6" fill="#FFFFFF" />
              <rect x="6" y="16" width="6" height="6" fill="#FFFFFF" />
              <rect x="16" y="16" width="6" height="6" fill="#004C8F" />
            </svg>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-bold tracking-tight text-base">
                  Credit Decision Framework
                </span>
                <span className="text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded bg-white/15 text-blue-100">
                  Prototype
                </span>
              </div>
              <p className="text-[11px] text-blue-100/90">
                {auth?.role === 'officer'
                  ? 'Credit Underwriting & Risk Workbench'
                  : auth?.role === 'admin'
                    ? 'Higher Authority Governance & Rollback Control'
                    : 'Retail Credit Application Portal'}
              </p>
            </div>
          </Link>

          <nav className="flex items-center gap-5 text-sm">
            {auth?.role === 'applicant' && (
              <>
                <Link to="/dashboard" className="text-blue-100 hover:text-white font-medium">
                  My Applications
                </Link>
                <Link to="/apply" className="text-blue-100 hover:text-white font-medium">
                  + Apply
                </Link>
                <Link to="/notifications" className="text-blue-100 hover:text-white font-medium flex items-center gap-1.5">
                  Notifications
                  {unreadCount > 0 && (
                    <span className="px-1.5 py-0.5 text-[11px] font-bold rounded-full bg-[#ED1C24] text-white">
                      {unreadCount}
                    </span>
                  )}
                </Link>
              </>
            )}
            {auth?.role === 'officer' && (
              <>
                <Link to="/officer" className="text-blue-100 hover:text-white font-medium">
                  Review Queue
                </Link>
                <Link to="/monitoring" className="text-blue-100 hover:text-white font-medium">
                  Monitoring
                </Link>
                <Link to="/policies" className="text-blue-100 hover:text-white font-medium">
                  Policy Archive
                </Link>
              </>
            )}
            {auth?.role === 'admin' && (
              <>
                <Link to="/admin" className="text-blue-100 hover:text-white font-medium">
                  Admin &amp; Oversight
                </Link>
                <Link to="/monitoring" className="text-blue-100 hover:text-white font-medium">
                  Monitoring
                </Link>
                <Link to="/policies" className="text-blue-100 hover:text-white font-medium">
                  Policy Archive
                </Link>
              </>
            )}
            <button
              onClick={handleLogout}
              className="px-3 py-1.5 rounded border border-white/30 text-xs font-semibold hover:bg-[#00386B] transition-colors"
            >
              Log Out
            </button>
          </nav>
        </div>
      </div>
    </header>
  )
}
