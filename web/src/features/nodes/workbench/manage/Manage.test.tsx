// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactElement } from 'react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../../../../api/client'
import { ALL_PERMISSIONS, type Contact, type LoginResult, type RepeaterStatus } from '../../../../api/types'
import { StaticAuthProvider } from '../../../../auth/AuthContext'
import { ToastProvider } from '../../../../components/Toast'
import { ClockPanel } from './ClockPanel'
import { ManageConsole } from './ManageConsole'
import { SessionStrip } from './SessionStrip'
import { SettingsPanel } from './SettingsPanel'
import { groupStatus, headline } from './StatusPanel'
import { loadSession, saveLogin } from './session'

/** Minimal stand-in for user-event, which this project does not depend on. */
const userEvent = {
  click: async (el: Element) => {
    await act(async () => {
      fireEvent.click(el)
    })
  },
  clear: async (el: Element) => {
    await act(async () => {
      fireEvent.change(el, { target: { value: '' } })
    })
  },
  type: async (el: Element, text: string) => {
    for (const part of text.split(/(\{[A-Za-z]+\})/).filter(Boolean)) {
      await act(async () => {
        const m = /^\{(\w+)\}$/.exec(part)
        if (m) fireEvent.keyDown(el, { key: m[1] })
        else fireEvent.change(el, { target: { value: (el as HTMLInputElement).value + part } })
      })
    }
  },
}

const K = 'a1'.repeat(32)
const contact = { public_key: K, name: 'Pine Hill RPT', type: 2, has_saved_password: false } as unknown as Contact
const good: LoginResult = { ok: true, admin: true, role: 'admin', permissions: 3, server_time: Math.floor(Date.now() / 1000) - 5400, firmware_level: 9 }

function wrap(ui: ReactElement, perms = ALL_PERMISSIONS) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <StaticAuthProvider permissions={perms}>
          <ToastProvider>{ui}</ToastProvider>
        </StaticAuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/** A repeater that answers the firmware's way and keeps what is set. */
function fakeRepeater(over: Record<string, string> = {}) {
  const v: Record<string, string> = { name: 'Pine Hill RPT', radio: '910.525,62.5,7,5', tx: '22', repeat: 'on', 'advert.interval': '120', 'flood.advert.interval': '12', 'flood.max': '64', af: '1.0', rxdelay: '0.0', txdelay: '0.5', 'direct.txdelay': '0.2', 'agc.reset.interval': '0', 'path.hash.mode': '0', ...over }
  const sent: string[] = []
  const reply = async (_k: string, cmd: string) => {
    sent.push(cmd)
    const g = /^get (.+)$/.exec(cmd)
    if (g) return { reply: g[1] in v ? `> ${v[g[1]]}` : `??: ${g[1]}` }
    if (cmd === 'region list allowed') return { reply: '*,north' }
    if (cmd === 'region list denied') return { reply: '-none-' }
    const s = /^set (\S+) (.*)$/.exec(cmd)
    if (s) {
      v[s[1]] = s[2]
      return { reply: s[1] === 'radio' ? 'OK - reboot to apply' : 'OK' }
    }
    if (cmd === 'clock sync') return { reply: 'OK - clock set: 14:03 - 20/12/2026 UTC' }
    if (cmd === 'clock') return { reply: '14:03 - 20/12/2026 UTC' }
    return { reply: 'Unknown command' }
  }
  return { sent, reply, v }
}

beforeEach(() => {
  sessionStorage.clear()
  vi.restoreAllMocks()
})

describe('SettingsPanel', () => {
  it('reads every setting one command at a time, then shows them with their age', async () => {
    const r = fakeRepeater()
    vi.spyOn(api, 'repeaterCli').mockImplementation(r.reply)
    wrap(<SettingsPanel contact={contact} />)
    expect(screen.getByText(/Nothing read yet/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Read from repeater' }))
    await screen.findByLabelText(/Transmit power/)
    expect(r.sent.slice(0, 3)).toEqual(['get name', 'get radio', 'get tx'])
    expect(r.sent).toContain('get path.hash.mode')
    expect(r.sent).toContain('region list allowed')
    expect(screen.getByLabelText(/Transmit power/)).toHaveValue('22')
    expect(screen.getByLabelText('Frequency MHz')).toHaveValue('910.525')
    expect(screen.getByLabelText(/Flood max hops/)).toHaveValue('64')
    expect(screen.getByLabelText(/Airtime factor/)).toHaveValue('1')
    expect(screen.getByText(/Flood allowed:/).textContent).toContain('*, north')
    expect(screen.getByText(/Read/, { selector: 'p' }).textContent).toMatch(/ago|just now/)
  })

  it('validates, shows the diff with exact commands, applies, and reads back', async () => {
    const r = fakeRepeater()
    vi.spyOn(api, 'repeaterCli').mockImplementation(r.reply)
    vi.spyOn(api, 'createMarker').mockResolvedValue({} as never)
    wrap(<SettingsPanel contact={contact} />)
    await userEvent.click(screen.getByRole('button', { name: 'Read from repeater' }))
    const tx = await screen.findByLabelText(/Transmit power/)
    await userEvent.clear(tx)
    await userEvent.type(tx, '40')
    expect(screen.getByText('Use a value from -9 to 30 dBm.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Review changes' })).toBeDisabled()
    await userEvent.clear(tx)
    await userEvent.type(tx, '17')
    await userEvent.click(screen.getByRole('button', { name: 'Review changes' }))
    const review = screen.getByRole('region', { name: 'Review changes' })
    expect(within(review).getByLabelText('old value')).toHaveTextContent('- 22')
    expect(within(review).getByLabelText('new value')).toHaveTextContent('+ 17')
    expect(within(review).getByText('set tx 17')).toBeInTheDocument()
    expect(within(review).queryByRole('alert')).toBeNull()
    r.sent.length = 0
    await userEvent.click(within(review).getByRole('button', { name: 'Apply 1 change' }))
    const result = await screen.findByRole('region', { name: 'Apply result' })
    expect(r.sent).toEqual(['set tx 17', 'get tx'])
    expect(within(result).getByText('Confirmed')).toBeInTheDocument()
    expect(api.createMarker).toHaveBeenCalledWith(K, expect.objectContaining({ kind: 'config' }))
  })

  it('a radio change warns it can cut the repeater off and needs the typed confirmation', async () => {
    const r = fakeRepeater()
    vi.spyOn(api, 'repeaterCli').mockImplementation(r.reply)
    wrap(<SettingsPanel contact={contact} />, ALL_PERMISSIONS.filter((p) => p !== 'network:diagnose'))
    await userEvent.click(screen.getByRole('button', { name: 'Read from repeater' }))
    const sf = await screen.findByLabelText('SF 5-12')
    await userEvent.clear(sf)
    await userEvent.type(sf, '9')
    await userEvent.click(screen.getByRole('button', { name: 'Review changes' }))
    const review = screen.getByRole('region', { name: 'Review changes' })
    expect(within(review).getByRole('alert')).toHaveTextContent('Can cut the repeater off')
    expect(within(review).getByText('set radio 910.525,62.5,9,5')).toBeInTheDocument()
    const apply = within(review).getByRole('button', { name: 'Apply 1 change' })
    expect(apply).toBeDisabled()
    await userEvent.type(within(review).getByLabelText(/Type/), 'apply radio')
    expect(apply).toBeEnabled()
    await userEvent.click(apply)
    const result = await screen.findByRole('region', { name: 'Apply result' })
    expect(within(result).getByText(/Takes effect at the next reboot/)).toBeInTheDocument()
    expect(within(result).getByRole('button', { name: /Reboot repeater/ })).toBeInTheDocument()
  })

  it('stops at a rejected set and says what the repeater replied', async () => {
    const r = fakeRepeater()
    vi.spyOn(api, 'repeaterCli').mockImplementation(async (k, cmd) => (cmd === 'set flood.max 8' ? { reply: 'Error, max 64' } : r.reply(k, cmd)))
    wrap(<SettingsPanel contact={contact} />)
    await userEvent.click(screen.getByRole('button', { name: 'Read from repeater' }))
    const fm = await screen.findByLabelText(/Flood max hops/)
    await userEvent.clear(fm)
    await userEvent.type(fm, '8')
    await userEvent.click(screen.getByRole('button', { name: 'Review changes' }))
    await userEvent.click(screen.getByRole('button', { name: 'Apply 1 change' }))
    const result = await screen.findByRole('region', { name: 'Apply result' })
    expect(within(result).getByText('Rejected')).toBeInTheDocument()
    expect(within(result).getByText(/Error, max 64/)).toBeInTheDocument()
  })

  it('shows a cached read after a reload, with its age, and sends nothing', () => {
    sessionStorage.setItem(`hoplight.repeaterSettings.${K}`, JSON.stringify({ at: Date.now() - 600_000, values: { tx: '22', name: 'Pine Hill RPT' }, regions: null }))
    const spy = vi.spyOn(api, 'repeaterCli')
    wrap(<SettingsPanel contact={contact} />)
    expect(screen.getByLabelText(/Transmit power/)).toHaveValue('22')
    expect(screen.getByText(/(9|10)m ago/)).toBeInTheDocument()
    expect(spy).not.toHaveBeenCalled()
  })

  it('without the repeater:admin permission nothing can be read', () => {
    wrap(<SettingsPanel contact={contact} />, ['read'])
    expect(screen.getByRole('button', { name: 'Read from repeater' })).toBeDisabled()
  })
})

describe('ManageConsole', () => {
  it('runs a command, recalls it with Up, and shows async replies', async () => {
    const spy = vi.spyOn(api, 'repeaterCli').mockResolvedValue({ reply: 'v1.19.0 (Build: 1 Jan 2026)' })
    wrap(<ManageConsole contact={contact} />)
    const input = screen.getByLabelText('Console command')
    await userEvent.type(input, 'ver{Enter}')
    await screen.findByText(/v1\.19\.0/)
    expect(spy).toHaveBeenCalledWith(K, 'ver')
    await userEvent.type(input, '{ArrowUp}')
    expect(input).toHaveValue('ver')
  })
  it('suggestions fill the input', async () => {
    wrap(<ManageConsole contact={contact} />)
    await userEvent.click(screen.getByRole('button', { name: 'get radio' }))
    expect(screen.getByLabelText('Console command')).toHaveValue('get radio')
  })
  it('asks before a reboot and sends nothing until confirmed', async () => {
    const spy = vi.spyOn(api, 'repeaterCli').mockResolvedValue({ reply: 'OK - rebooting' })
    wrap(<ManageConsole contact={contact} />)
    await userEvent.type(screen.getByLabelText('Console command'), 'reboot{Enter}')
    expect(spy).not.toHaveBeenCalled()
    await userEvent.click(screen.getAllByRole('button', { name: 'Send' }).at(-1)!)
    await waitFor(() => expect(spy).toHaveBeenCalledWith(K, 'reboot'))
  })
  it('shows a failed command as an error line', async () => {
    vi.spyOn(api, 'repeaterCli').mockRejectedValue(new Error('no response from the repeater'))
    wrap(<ManageConsole contact={contact} />)
    await userEvent.type(screen.getByLabelText('Console command'), 'ver{Enter}')
    expect(await screen.findByText('Error: no response from the repeater')).toBeInTheDocument()
  })
})

describe('SessionStrip', () => {
  it('shows a stored session after a reload without sending anything', () => {
    saveLogin(K, good, Date.now() - 12 * 60_000)
    const spy = vi.spyOn(api, 'repeaterLogin')
    wrap(<SessionStrip contact={contact} />)
    expect(screen.getByText('Logged in as admin')).toBeInTheDocument()
    expect(screen.getByText(/firmware level 9, logged in 1[12]m ago, not re-checked/)).toBeInTheDocument()
    expect(screen.getByText(/Admin: can read status, change settings and run commands \(0x3\)/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Log in again' })).toBeInTheDocument()
    expect(spy).not.toHaveBeenCalled()
  })
  it('offers forgetting the saved password only when one is saved', async () => {
    saveLogin(K, good)
    const forget = vi.spyOn(api, 'forgetPassword').mockResolvedValue(undefined)
    wrap(<SessionStrip contact={{ ...contact, has_saved_password: true }} />)
    await userEvent.click(screen.getByRole('button', { name: 'Forget saved password' }))
    expect(forget).toHaveBeenCalledWith(K)
  })
  it('logs in with a typed password and stores the session', async () => {
    const login = vi.spyOn(api, 'repeaterLogin').mockResolvedValue(good)
    wrap(<SessionStrip contact={contact} />)
    expect(screen.getByText('Not logged in')).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Password'), 'password')
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }))
    await waitFor(() => expect(loadSession(K)?.status).toBe('active'))
    expect(login).toHaveBeenCalledWith(K, { password: 'password', use_saved: false, save: false })
  })
  it('says so when the login was rejected', () => {
    saveLogin(K, { ...good, ok: false })
    wrap(<SessionStrip contact={contact} />)
    expect(screen.getByText('Login rejected')).toBeInTheDocument()
  })
})

describe('ClockPanel', () => {
  it('shows the skew at login and syncs, then reads the clock back', async () => {
    saveLogin(K, good)
    vi.spyOn(api, 'contactReachability').mockResolvedValue({ clock_skew_secs: -5400, clock_status: 'wrong' } as never)
    const r = fakeRepeater()
    vi.spyOn(api, 'repeaterCli').mockImplementation(r.reply)
    wrap(<ClockPanel contact={contact} />)
    expect(await screen.findAllByText('1 h 30 min behind')).not.toHaveLength(0)
    await userEvent.click(screen.getByRole('button', { name: 'Sync clock' }))
    await screen.findByText(/Clock set\. Read back: 2026-12-20 14:03 UTC/)
    expect(r.sent).toEqual(['clock sync', 'clock'])
  })
  it('says why a sync was refused', async () => {
    const spy = vi.spyOn(api, 'repeaterCli')
    spy.mockResolvedValueOnce({ reply: 'ERR: clock cannot go backwards' }).mockResolvedValue({ reply: '14:03 - 20/12/2026 UTC' })
    vi.spyOn(api, 'contactReachability').mockResolvedValue({ clock_skew_secs: null } as never)
    wrap(<ClockPanel contact={contact} />)
    await userEvent.click(screen.getByRole('button', { name: 'Sync clock' }))
    expect(await screen.findByText(/Refused: the repeater clock is ahead/)).toBeInTheDocument()
  })
})

describe('status groups', () => {
  const s = { battery_mv: 4100, tx_queue_len: 0, noise_floor: -112, last_rssi: -80, packets_recv: 1000, packets_sent: 500, tx_air_secs: 360, uptime_secs: 36000, sent_flood: 3, sent_direct: 4, recv_flood: 5, recv_direct: 6, err_events: 0, last_snr: 4.5, flood_dups: 1, direct_dups: 2 } as unknown as RepeaterStatus
  it('groups by meaning, not 17 flat rows', () => {
    const g = groupStatus(s)
    expect(g.map((x) => x.id)).toEqual(['radio', 'traffic', 'power'])
    expect(g[0].rows.map((r) => r.k)).toContain('Noise floor at repeater')
    expect(g[1].rows.map((r) => r.k)).toContain('Packets received')
    expect(g[2].rows.map((r) => r.k)).toEqual(['Battery', 'Uptime'])
  })
  it('leaves out figures the repeater did not report and adds room rows only for rooms', () => {
    expect(groupStatus(s)[0].rows.map((r) => r.k)).not.toContain('RX airtime')
    expect(groupStatus({ ...s, posted: 3, post_push: 4 } as RepeaterStatus).map((x) => x.id)).toContain('room')
  })
  it('four headline figures', () => {
    expect(headline(s).map((h) => h.k)).toEqual(['Battery', 'Uptime', 'Noise floor', 'TX airtime'])
    expect(headline(s)[3].v).toBe('1.00%')
  })
})
