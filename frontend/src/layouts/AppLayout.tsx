import { useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import {
  AudioLines, Bot, CalendarDays, ClipboardList, Flower2, History, LayoutDashboard, LogOut, Menu, Settings, ShoppingBag,
  Stethoscope, UserCircle, Users, X, type LucideIcon,
} from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { isAdmin, isStaff } from '../utils/roles'
import { cn } from '../utils/cn'

interface Item {
  to: string
  label: string
  icon: LucideIcon
  show?: boolean
}

export default function AppLayout() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [open, setOpen] = useState(false)
  const staff = isStaff(user)

  const sections: { title: string; items: Item[] }[] = [
    {
      title: 'Overview',
      items: [
        { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
        { to: '/assistants', label: 'AI Assistants', icon: Bot },
      ],
    },
    {
      title: 'Assistants',
      items: [
        { to: '/chat/clinic', label: 'Clinic Assistant', icon: Stethoscope },
        { to: '/chat/florist', label: 'Florist Assistant', icon: Flower2 },
        { to: '/intake', label: 'Intake Agent', icon: AudioLines, show: staff },
        { to: '/history', label: 'Conversation History', icon: History },
      ],
    },
    {
      title: 'Clinic',
      items: [
        { to: '/clinic/doctors', label: staff ? 'Doctor Management' : 'Doctors', icon: Users },
        { to: '/clinic/appointments', label: staff ? 'Appointments' : 'My Appointments', icon: CalendarDays },
      ],
    },
    {
      title: 'Florist',
      items: [
        { to: '/florist/products', label: staff ? 'Product Management' : 'Flower Catalogue', icon: ShoppingBag },
        { to: '/florist/orders', label: staff ? 'Order Management' : 'My Orders', icon: ClipboardList },
      ],
    },
    {
      title: 'Account',
      items: [
        { to: '/profile', label: 'Profile', icon: UserCircle },
        { to: '/settings', label: 'Settings', icon: Settings },
        { to: '/admin/users', label: 'User Management', icon: Users, show: isAdmin(user) },
      ],
    },
  ]

  const nav = (
    <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4" aria-label="Main">
      {sections.map((s) => (
        <div key={s.title}>
          <p className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">{s.title}</p>
          <div className="space-y-0.5">
            {s.items
              .filter((i) => i.show !== false)
              .map((i) => (
                <NavLink
                  key={i.to}
                  to={i.to}
                  onClick={() => setOpen(false)}
                  className={({ isActive }) =>
                    cn(
                      'flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors',
                      isActive ? 'bg-indigo-50 font-medium text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300' : 'text-muted hover:bg-surface-2 hover:text-fg',
                    )
                  }
                >
                  <i.icon className="h-4 w-4" />
                  {i.label}
                </NavLink>
              ))}
          </div>
        </div>
      ))}
    </nav>
  )

  const isChat = location.pathname.startsWith('/chat/')

  return (
    <div className="flex h-full">
      <aside className={cn('fixed inset-y-0 left-0 z-50 flex w-64 flex-col border-r border-line bg-surface transition-transform lg:static lg:translate-x-0', open ? 'translate-x-0' : '-translate-x-full')}>
        <div className="flex h-16 items-center gap-2 border-b border-line px-5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-white">
            <Bot className="h-4.5 w-4.5" />
          </div>
          <span className="font-semibold">AgentHub</span>
          <button className="ml-auto lg:hidden" onClick={() => setOpen(false)} aria-label="Close menu">
            <X className="h-5 w-5" />
          </button>
        </div>
        {nav}
        <div className="border-t border-line p-3">
          <div className="flex items-center gap-3 rounded-lg px-2 py-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-indigo-100 text-sm font-semibold text-indigo-700 dark:bg-indigo-900/50 dark:text-indigo-300">
              {user?.fullName.charAt(0).toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{user?.fullName}</p>
              <p className="truncate text-xs text-muted">{user?.roles.join(', ').toLowerCase()}</p>
            </div>
            <button
              onClick={() => {
                logout()
                navigate('/login')
              }}
              className="rounded-lg p-1.5 text-muted hover:bg-surface-2 hover:text-red-600"
              aria-label="Sign out"
              title="Sign out"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>
      {open && <div className="fixed inset-0 z-40 bg-black/30 lg:hidden" onClick={() => setOpen(false)} />}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 shrink-0 items-center gap-3 border-b border-line bg-surface px-4 lg:hidden">
          <button onClick={() => setOpen(true)} aria-label="Open menu" className="rounded-lg p-1.5 hover:bg-surface-2">
            <Menu className="h-5 w-5" />
          </button>
          <span className="font-semibold">AgentHub</span>
        </header>
        {isChat ? (
          <main className="min-h-0 flex-1 overflow-hidden">
            <Outlet />
          </main>
        ) : (
          <main className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
            <div className="mx-auto max-w-7xl">
              <Outlet />
            </div>
          </main>
        )}
      </div>
    </div>
  )
}
