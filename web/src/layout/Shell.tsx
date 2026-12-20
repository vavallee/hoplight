// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import clsx from 'clsx'
import {
  Activity,
  Battery,
  ChevronDown,
  Gauge, HeartPulse,
  Hash,
  Info,
  LayoutDashboard,
  LogOut,
  Map as MapIcon,
  Menu,
  MessageSquare,
  Network,
  Radio as RadioIcon,
  RadioTower,
  Shield,
  Stethoscope,
  User as UserIcon,
  Users,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from 'react'
import { Link, NavLink, useLocation } from 'react-router'
import { skipToken, useQuery } from '@tanstack/react-query'
import { api } from '../api/client'
import { useAllContacts, useRadio, useWsStatus } from '../api/hooks'
import { qk } from '../api/queryKeys'
import type { Contact, Permission, RadioConnState } from '../api/types'
import { useAuth } from '../auth/AuthContext'
import { CountBadge } from '../components/Badge'
import { RelativeTime } from '../components/RelativeTime'
import { bandwidthKHz, battery, batteryPercent, freqMHz } from '../lib/format'
import { isRelay, manageHref } from '../lib/nodes'
import { useLiveUpdates } from './useLiveUpdates'

interface NavItem {
  to: string
  label: string
  icon: ComponentType<{ className?: string }>
  perm?: Permission
  end?: boolean
  badge?: 'unread'
}

export const NAV: { section: string; items: NavItem[]; repeaters?: boolean }[] = [
  {
    section: 'Network',
    items: [
      { to: '/', label: 'Overview', icon: LayoutDashboard, end: true },
      { to: '/map', label: 'Map', icon: MapIcon },
      { to: '/topology', label: 'Topology', icon: Network },
      { to: '/nodes', label: 'Nodes', icon: Users },
    ],
  },
  {
    // Everything about repeaters in one place: the fleet, the ones I manage,
    // their health and the tests that measure their links.
    section: 'Repeater management',
    repeaters: true,
    items: [
      { to: '/repeaters', label: 'Repeaters', icon: RadioTower },
      { to: '/health', label: 'Health', icon: HeartPulse },
      { to: '/diagnostics', label: 'Diagnostics', icon: Stethoscope },
    ],
  },
  {
    section: 'Traffic',
    items: [
      { to: '/messages', label: 'Messages', icon: MessageSquare, badge: 'unread' },
      { to: '/packets', label: 'Packets', icon: Activity },
      { to: '/channels', label: 'Channels', icon: Hash },
    ],
  },
  {
    section: 'Settings',
    items: [
      { to: '/radio', label: 'My radio', icon: RadioIcon },
      { to: '/admin', label: 'Admin', icon: Shield, perm: 'admin' },
      { to: '/about', label: 'About', icon: Info },
    ],
  },
]

/** Repeaters and room servers I manage: those with an admin password saved
 * in HopLight, then favourites. Each gets its own entry in the navigation. */
function useManagedRepeaters(): Contact[] {
  const { data } = useAllContacts()
  return useMemo(
    () =>
      (data ?? [])
        .filter((c) => isRelay(c.type) && (c.has_saved_password || c.favorite))
        .sort((a, b) => Number(b.has_saved_password) - Number(a.has_saved_password) || (a.name || a.public_key).localeCompare(b.name || b.public_key))
        .slice(0, 8),
    [data],
  )
}

const STATE_STYLE: Record<RadioConnState, { dot: string; text: string; label: string }> = {
  connected: { dot: 'bg-emerald-400', text: 'text-emerald-400', label: 'Connected' },
  syncing: { dot: 'bg-sky-400 animate-pulse', text: 'text-sky-400', label: 'Syncing' },
  connecting: { dot: 'bg-amber-400 animate-pulse', text: 'text-amber-400', label: 'Connecting' },
  disconnected: { dot: 'bg-red-400', text: 'text-red-400', label: 'Disconnected' },
  paused: { dot: 'bg-zinc-500', text: 'text-zinc-400', label: 'Paused' },
  disabled: { dot: 'bg-zinc-600', text: 'text-zinc-400', label: 'Disabled' },
}

export function radioStateStyle(s: RadioConnState | undefined) {
  return STATE_STYLE[s ?? 'disconnected'] ?? STATE_STYLE.disconnected
}

function useUnreadTotal(): number {
  const { data } = useQuery({ queryKey: qk.conversations, queryFn: api.conversations, staleTime: 30_000 })
  return (data ?? []).reduce((n, c) => n + (c.unread || 0), 0)
}

/** True on the page of a repeater or room server, read from the contact
 * already cached by that page; it never fetches. */
function useOnRelayPage(): boolean {
  const { pathname } = useLocation()
  const key = /^\/nodes\/([0-9a-f]{64})(\/|$)/.exec(pathname)?.[1] ?? ''
  const { data } = useQuery<Contact>({ queryKey: qk.contact(key), queryFn: skipToken, enabled: false })
  return key !== '' && data !== undefined && isRelay(data.type)
}

function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { can } = useAuth()
  const unread = useUnreadTotal()
  // A repeater's node page belongs to Repeaters in the navigation, not Nodes.
  const onRelay = useOnRelayPage()
  const managed = useManagedRepeaters()
  const { pathname } = useLocation()
  const onManaged = managed.some((c) => pathname.startsWith(`/nodes/${c.public_key}`))
  const active = (to: string, isActive: boolean) =>
    to === '/nodes' ? isActive && !onRelay : to === '/repeaters' ? (isActive || onRelay) && !onManaged : isActive
  return (
    <nav aria-label="Main" className="flex h-full flex-col gap-4 overflow-y-auto px-2 py-3">
      {NAV.map((g) => {
        const items = g.items.filter((i) => !i.perm || can(i.perm))
        if (!items.length) return null
        return (
          <div key={g.section}>
            <p className="px-2 pb-1 text-[11px] font-semibold tracking-wider text-zinc-400 uppercase lg:block md:hidden">{g.section}</p>
            <ul className="space-y-0.5">
              {items.map((i) => (
                <li key={i.to}>
                  <NavLink
                    to={i.to}
                    end={i.end}
                    onClick={onNavigate}
                    title={i.label}
                    className={({ isActive }) =>
                      clsx(
                        'flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm font-medium transition-colors',
                        active(i.to, isActive) ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-100',
                      )
                    }
                  >
                    {({ isActive }) => (
                      <>
                        <i.icon className={clsx('h-4 w-4 shrink-0', active(i.to, isActive) && 'text-emerald-400')} />
                        <span className="flex-1 truncate md:hidden lg:inline">{i.label}</span>
                        {i.badge === 'unread' && unread > 0 && (
                          <span className="md:hidden lg:inline">
                            <CountBadge count={unread} label={`${unread} unread messages`} />
                          </span>
                        )}
                      </>
                    )}
                  </NavLink>
                  {g.repeaters && i.to === '/repeaters' && managed.length > 0 && (
                    <ul className="mt-0.5 space-y-0.5 md:hidden lg:block" aria-label="Repeaters I manage">
                      {managed.map((c) => {
                        const on = pathname.startsWith(`/nodes/${c.public_key}`)
                        return (
                          <li key={c.public_key}>
                            <Link
                              to={manageHref(c.public_key)}
                              onClick={onNavigate}
                              title={`${c.name || '(unnamed)'} (${c.public_key.slice(0, 2)})`}
                              aria-current={on ? 'page' : undefined}
                              className={clsx(
                                'ml-6 flex items-center gap-2 rounded-md px-2 py-1 text-xs transition-colors',
                                on ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-100',
                              )}
                            >
                              <span className="min-w-0 flex-1 truncate">{c.name || '(unnamed)'}</span>
                              <span className="shrink-0 font-mono text-[10px] text-zinc-400">{c.public_key.slice(0, 2)}</span>
                            </Link>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )
      })}
    </nav>
  )
}

function WsIndicator() {
  const ws = useWsStatus()
  const map = {
    open: { c: 'bg-emerald-400', t: 'Live updates connected' },
    connecting: { c: 'bg-amber-400 animate-pulse', t: 'Connecting live updates' },
    reconnecting: { c: 'bg-amber-400 animate-pulse', t: `Live updates reconnecting (attempt ${ws.attempts})` },
    closed: { c: 'bg-zinc-600', t: 'Live updates stopped' },
    idle: { c: 'bg-zinc-600', t: 'Live updates idle' },
  }[ws.status]
  return (
    <span className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-zinc-400" title={map.t} role="status" aria-label={map.t}>
      <span className={clsx('h-2 w-2 rounded-full', map.c)} aria-hidden="true" />
      <span className="hidden sm:inline">{ws.status === 'open' ? 'Live' : ws.status === 'reconnecting' ? 'Reconnecting' : 'Offline'}</span>
    </span>
  )
}

function RadioStatusBar() {
  const { data } = useRadio()
  const st = data?.state
  const self = st?.self
  const style = radioStateStyle(st?.state)
  const noise = data?.stats?.radio?.noise_floor
  const mv = data?.stats?.core?.battery_mv ?? st?.battery?.battery_mv
  const pct = batteryPercent(mv)
  return (
    <Link to="/radio" className="flex min-w-0 items-center gap-3 rounded-md px-2 py-1 text-xs hover:bg-zinc-800/60" title={st?.error ? `My radio: ${st.error}` : 'My radio: the companion HopLight is connected to'}>
      <span className="hidden text-zinc-400 md:inline">My radio</span>
      <span className="inline-flex items-center gap-1.5">
        <span className={clsx('h-2 w-2 rounded-full', style.dot)} aria-hidden="true" />
        <span className={clsx('font-medium', style.text)}>{style.label}</span>
      </span>
      {self && (
        <>
          <span className="hidden max-w-40 truncate font-medium text-zinc-100 sm:inline">{self.name}</span>
          <span className="hidden font-mono text-zinc-400 md:inline">
            {freqMHz(self.freq_khz)} · SF{self.sf} · {bandwidthKHz(self.bandwidth_hz)}
          </span>
        </>
      )}
      {mv ? (
        <span className="hidden items-center gap-1 text-zinc-400 lg:inline-flex" title={`My radio's battery: ${battery(mv)}`}>
          <Battery className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="font-mono">{pct !== null ? `${pct}%` : battery(mv)}</span>
        </span>
      ) : null}
      {noise !== undefined && (
        <span className="hidden items-center gap-1 text-zinc-400 lg:inline-flex" title="Noise floor at my radio">
          <Gauge className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="font-mono">{noise} dBm</span>
        </span>
      )}
      {st?.last_rx_at && (
        <span className="hidden text-zinc-400 xl:inline">
          Last received <RelativeTime ms={Date.parse(st.last_rx_at)} />
        </span>
      )}
    </Link>
  )
}

function UserMenu() {
  const { me, logout } = useAuth()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', esc)
    }
  }, [open])
  const u = me?.user
  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-sm text-zinc-300 hover:bg-zinc-800"
      >
        <UserIcon className="h-4 w-4" aria-hidden="true" />
        <span className="hidden max-w-32 truncate sm:inline">{u?.display_name || u?.username}</span>
        <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-30 mt-1 w-56 rounded-md border border-zinc-800 bg-zinc-900 py-1 shadow-xl">
          <div className="border-b border-zinc-800 px-3 py-2 text-xs">
            <p className="truncate font-medium text-zinc-100">{u?.username}</p>
            <p className="text-zinc-400">
              {u?.role} · {me?.via}
            </p>
          </div>
          <Link role="menuitem" to="/account" onClick={() => setOpen(false)} className="flex items-center gap-2 px-3 py-1.5 text-sm text-zinc-300 hover:bg-zinc-800">
            <UserIcon className="h-4 w-4" /> Account
          </Link>
          <button role="menuitem" type="button" onClick={() => void logout()} className="flex w-full items-center gap-2 px-3 py-1.5 text-sm text-zinc-300 hover:bg-zinc-800">
            <LogOut className="h-4 w-4" /> Sign out
          </button>
        </div>
      )}
    </div>
  )
}

export function Shell({ children }: { children: ReactNode }) {
  useLiveUpdates()
  const [mobileOpen, setMobileOpen] = useState(false)
  const loc = useLocation()
  // Full-bleed views manage their own scrolling and padding.
  const fullBleed = /^\/(map|topology|messages)(\/|$)/.test(loc.pathname)
  return (
    <div className="flex h-dvh flex-col bg-zinc-950 text-zinc-200">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded focus:bg-zinc-800 focus:px-3 focus:py-1">
        Skip to content
      </a>
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-zinc-800 bg-zinc-950 px-2 sm:px-3">
        <button type="button" className="rounded p-1.5 text-zinc-400 hover:bg-zinc-800 md:hidden" onClick={() => setMobileOpen(true)} aria-label="Open navigation">
          <Menu className="h-5 w-5" />
        </button>
        <Link to="/" className="flex items-center gap-2 pr-2 font-semibold text-zinc-100" aria-label="HopLight home">
          <img src="/logo.png" alt="" className="h-8 w-8" />
          <span className="hidden sm:inline">HopLight</span>
        </Link>
        <div className="min-w-0 flex-1">
          <RadioStatusBar />
        </div>
        <WsIndicator />
        <UserMenu />
      </header>
      <div className="flex min-h-0 flex-1">
        <aside className="hidden shrink-0 border-r border-zinc-800 bg-zinc-950 md:block md:w-14 lg:w-52">
          <Sidebar />
        </aside>
        {mobileOpen && (
          <div className="fixed inset-0 z-40 md:hidden">
            <div className="absolute inset-0 bg-black/60" onClick={() => setMobileOpen(false)} aria-hidden="true" />
            <aside className="relative h-full w-60 border-r border-zinc-800 bg-zinc-950">
              <div className="flex h-12 items-center justify-between border-b border-zinc-800 px-3">
                <span className="font-semibold text-zinc-100">HopLight</span>
                <button type="button" onClick={() => setMobileOpen(false)} aria-label="Close navigation" className="rounded p-1 text-zinc-400 hover:bg-zinc-800">
                  <X className="h-5 w-5" />
                </button>
              </div>
              <Sidebar onNavigate={() => setMobileOpen(false)} />
            </aside>
          </div>
        )}
        <main id="main" className={clsx('min-w-0 flex-1', fullBleed ? 'overflow-hidden' : 'overflow-y-auto p-3 sm:p-4 lg:p-6')}>
          {children}
        </main>
      </div>
    </div>
  )
}
