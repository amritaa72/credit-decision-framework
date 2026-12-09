/**
 * BankHeader — compact dark-navy institutional top bar for legacy page wrappers,
 * sharing links across Applicant, Officer, and Admin Governance workspaces.
 */
import { Link, useNavigate } from 'react-router-dom'
import { authApi } from '../api/client'
import { useAuth } from '../context/AuthContext'
import { BrandLogo } from './AppShell'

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
    <header className="sticky top-0 z-30 bg-[#090D26]/95 backdrop-blur border-b border-[#1B268E]/45 shadow-lg shadow-black/25">
      <div className="h-0.5 bg-gradient-to-r from-[#0D17E7] via-[#3B5BFD] to-[#131C58]" />
      <div className="max-w-7xl mx-auto px-5 py-3 flex flex-wrap justify-between items-center gap-4">
        <Link to={homePath} className="flex items-center gap-3">
          <BrandLogo />
          <div>
            <div className="flex items-center gap-2">
              <span className="font-bold tracking-tight text-sm sm:text-base text-[#F5F6FC]">
                Credit Decision Governance
              </span>
              <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-[#131C58] border border-[#1B268E] text-[#B2B5CA]">
                Prototype
              </span>
            </div>
            <p className="text-[11px] text-[#646BA2]">
              {auth?.role === 'officer'
                ? 'Credit Underwriting & Risk Workbench'
                : auth?.role === 'admin'
                  ? 'Governance, Audit & Model Risk Console'
                  : 'Retail Credit Application Portal'}
            </p>
          </div>
        </Link>

        <nav className="flex flex-wrap items-center gap-4 text-xs font-semibold">
          {auth?.role === 'applicant' && (
            <>
              <Link to="/dashboard" className="text-[#B2B5CA] hover:text-white">My Applications</Link>
              <Link to="/apply" className="text-[#B2B5CA] hover:text-white">+ Apply</Link>
              <Link to="/privacy" className="text-[#B2B5CA] hover:text-white">Privacy &amp; Rights</Link>
              <Link to="/notifications" className="text-[#B2B5CA] hover:text-white flex items-center gap-1.5">
                Notifications
                {unreadCount > 0 && (
                  <span className="px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-rose-600 text-white">
                    {unreadCount}
                  </span>
                )}
              </Link>
            </>
          )}
          {auth?.role === 'officer' && (
            <>
              <Link to="/officer" className="text-[#B2B5CA] hover:text-white">Review Queue</Link>
              <Link to="/monitoring" className="text-[#B2B5CA] hover:text-white">Monitoring</Link>
              <Link to="/privacy" className="text-[#B2B5CA] hover:text-white">Privacy</Link>
              <Link to="/policies" className="text-[#B2B5CA] hover:text-white">Policy Archive</Link>
            </>
          )}
          {auth?.role === 'admin' && (
            <>
              <Link to="/admin" className="text-[#B2B5CA] hover:text-white">Console</Link>
              <Link to="/models" className="text-[#B2B5CA] hover:text-white">Models</Link>
              <Link to="/monitoring" className="text-[#B2B5CA] hover:text-white">Monitoring</Link>
              <Link to="/audit" className="text-[#B2B5CA] hover:text-white">Audit Trail</Link>
              <Link to="/privacy" className="text-[#B2B5CA] hover:text-white">Privacy</Link>
              <Link to="/policies" className="text-[#B2B5CA] hover:text-white">Policies</Link>
            </>
          )}
          <button
            onClick={handleLogout}
            className="px-3 py-1.5 rounded-lg border border-[#1B268E] text-xs font-semibold text-[#F5F6FC] hover:bg-[#131C58] transition-colors"
          >
            Log Out
          </button>
        </nav>
      </div>
    </header>
  )
}
