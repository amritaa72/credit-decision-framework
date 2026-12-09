/**
 * AppShell — NeuroBank-inspired dark-navy left-sidebar + top-bar shell.
 * Features an original custom geometric crest (never copying external brand marks),
 * collapsible desktop sidebar, responsive mobile drawer, and role-based links.
 */
import { useState } from 'react'
import type { ReactNode } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import {
  Activity,
  Bell,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Cpu,
  FilePlus2,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  Scale,
  ShieldCheck,
  X,
} from 'lucide-react'
import { authApi } from '../api/client'
import { useAuth } from '../context/AuthContext'

interface NavItem {
  to: string
  label: string
  icon: typeof LayoutDashboard
  badge?: number
}

interface Props {
  title?: string
  subtitle?: string
  unreadCount?: number
  children: ReactNode
}

export function BrandLogo() {
  return (
    <svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true" className="shrink-0">
      <defs>
        <linearGradient id="vcg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#0D17E7" />
          <stop offset="100%" stopColor="#1B268E" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="8" fill="url(#vcg)" />
      <path
        d="M16 6L24 10.5V16.5C24 21.2 20.6 25.1 16 26.5C11.4 25.1 8 21.2 8 16.5V10.5L16 6Z"
        fill="none"
        stroke="#F5F6FC"
        strokeWidth="1.75"
      />
      <path
        d="M12.5 16L15 18.5L20 13.5"
        fill="none"
        stroke="#60A5FA"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function AppShell({ title, subtitle, unreadCount = 0, children }: Props) {
  const { auth, logout } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const [collapsed, setCollapsed] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)

  async function handleLogout() {
    await authApi.logout().catch(() => {})
    logout()
    navigate('/login')
  }

  const navItems: NavItem[] =
    auth?.role === 'admin'
      ? [
          { to: '/admin', label: 'Governance Console', icon: LayoutDashboard },
          { to: '/monitoring', label: 'Drift & Fairness', icon: Activity },
          { to: '/models', label: 'Model Registry', icon: Cpu },
          { to: '/audit', label: 'Audit Explorer', icon: ShieldCheck },
          { to: '/privacy', label: 'Privacy & GDPR', icon: Lock },
          { to: '/policies', label: 'Policy Archive', icon: BookOpen },
        ]
      : auth?.role === 'officer'
        ? [
            { to: '/officer', label: 'Review Workbench', icon: Scale },
            { to: '/monitoring', label: 'Drift & Fairness', icon: Activity },
            { to: '/privacy', label: 'Privacy & Features', icon: Lock },
            { to: '/policies', label: 'Policy Archive', icon: BookOpen },
          ]
        : [
            { to: '/dashboard', label: 'My Applications', icon: LayoutDashboard },
            { to: '/apply', label: 'Apply for Credit', icon: FilePlus2 },
            { to: '/notifications', label: 'Notifications', icon: Bell, badge: unreadCount },
            { to: '/privacy', label: 'Privacy & Rights', icon: Lock },
          ]

  const homePath =
    auth?.role === 'officer' ? '/officer' : auth?.role === 'admin' ? '/admin' : '/dashboard'

  const roleLabel =
    auth?.role === 'admin'
      ? 'Governance Auditor'
      : auth?.role === 'officer'
        ? 'Credit Officer'
        : 'Applicant'

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#090D26] border-r border-[#1B268E]/40 text-[#F5F6FC]">
      <div className="flex items-center justify-between px-4 py-4 border-b border-[#1B268E]/35">
        <Link to={homePath} className="flex items-center gap-3 min-w-0">
          <BrandLogo />
          {!collapsed && (
            <div className="min-w-0">
              <p className="text-sm font-bold tracking-tight text-[#F5F6FC] truncate">
                Credit Governance
              </p>
              <p className="text-[10px] uppercase tracking-wider text-[#646BA2] font-semibold">
                Prototype Platform
              </p>
            </div>
          )}
        </Link>
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="hidden lg:inline-flex p-1.5 rounded-lg text-[#B2B5CA] hover:bg-[#131C58] hover:text-white transition-colors"
        >
          {collapsed ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
        </button>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          aria-label="Close navigation"
          className="lg:hidden p-1.5 rounded-lg text-[#B2B5CA] hover:bg-[#131C58]"
        >
          <X size={18} />
        </button>
      </div>

      <nav className="flex-1 px-2.5 py-4 space-y-1 overflow-y-auto">
        {navItems.map((item) => {
          const Icon = item.icon
          const active =
            location.pathname === item.to ||
            (item.to !== '/' && item.to !== '/admin' && item.to !== '/officer' && item.to !== '/dashboard' && location.pathname.startsWith(item.to))
          return (
            <Link
              key={item.to}
              to={item.to}
              onClick={() => setMobileOpen(false)}
              className={`flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl text-xs font-semibold transition-all ${
                active
                  ? 'bg-gradient-to-r from-[#0D17E7] to-[#1B268E] text-white shadow-md shadow-[#0D17E7]/25'
                  : 'text-[#B2B5CA] hover:bg-[#131C58]/60 hover:text-white'
              }`}
              title={collapsed ? item.label : undefined}
            >
              <span className="flex items-center gap-3 min-w-0">
                <Icon size={17} className="shrink-0" />
                {!collapsed && <span className="truncate">{item.label}</span>}
              </span>
              {!collapsed && item.badge !== undefined && item.badge > 0 && (
                <span className="px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-rose-600 text-white">
                  {item.badge}
                </span>
              )}
            </Link>
          )
        })}
      </nav>

      <div className="p-3 border-t border-[#1B268E]/35 space-y-2.5">
        {!collapsed && (
          <div className="rounded-xl bg-[#131C58]/55 border border-[#1B268E]/40 px-3 py-2">
            <p className="text-[10px] uppercase tracking-wider text-[#646BA2] font-semibold">
              Signed Role
            </p>
            <p className="text-xs font-semibold text-[#F5F6FC] truncate">{roleLabel}</p>
          </div>
        )}
        <button
          type="button"
          onClick={handleLogout}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl border border-[#1B268E]/60 text-xs font-semibold text-[#B2B5CA] hover:bg-[#131C58] hover:text-white transition-colors"
        >
          <LogOut size={15} />
          {!collapsed && <span>Log Out</span>}
        </button>
      </div>
    </div>
  )

  return (
    <div className="min-h-screen bg-[#050610] text-[#F5F6FC] flex">
      {/* Desktop sidebar */}
      <aside className={`hidden lg:block shrink-0 transition-all duration-200 ${collapsed ? 'w-[72px]' : 'w-64'}`}>
        <div className="sticky top-0 h-screen">{sidebarContent}</div>
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 h-full">{sidebarContent}</div>
          <div className="flex-1 bg-black/65" onClick={() => setMobileOpen(false)} />
        </div>
      )}

      {/* Main content area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 bg-[#050610]/90 backdrop-blur border-b border-[#1B268E]/35 px-5 py-3.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation"
              className="lg:hidden p-2 rounded-lg bg-[#131C58]/60 text-[#F5F6FC]"
            >
              <Menu size={18} />
            </button>
            <div className="min-w-0">
              {title && <h1 className="text-base sm:text-lg font-bold text-[#F5F6FC] truncate">{title}</h1>}
              {subtitle && <p className="text-xs text-[#B2B5CA] truncate">{subtitle}</p>}
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#131C58]/75 border border-[#1B268E]/60 text-[11px] font-semibold text-[#B2B5CA]">
              <span className="w-1.5 h-1.5 rounded-full bg-[#0D17E7]" />
              {roleLabel}
            </span>
          </div>
        </header>

        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 max-w-7xl w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  )
}
