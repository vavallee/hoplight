// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

// An optional pitch that follows the margin, so the antenna can be moved
// without looking at the screen. Off until the operator turns it on; Web Audio
// only, no audio files.

export const TONE_LOW_HZ = 220
export const TONE_HIGH_HZ = 880
/** The pitch for "no reading", below the range so it cannot be mistaken for a weak link. */
export const TONE_NONE_HZ = 110
const TONE_FROM_DB = -5
const TONE_TO_DB = 25

/** Pitch for a margin: -5 dB or less is TONE_LOW_HZ, 25 dB or more TONE_HIGH_HZ, two octaves in between by equal steps. Null is TONE_NONE_HZ. */
export function toneHz(margin: number | null | undefined): number {
  if (margin === null || margin === undefined || Number.isNaN(margin)) return TONE_NONE_HZ
  const t = Math.min(1, Math.max(0, (margin - TONE_FROM_DB) / (TONE_TO_DB - TONE_FROM_DB)))
  return TONE_LOW_HZ * Math.pow(TONE_HIGH_HZ / TONE_LOW_HZ, t)
}

type AudioCtor = new () => AudioContext

const ctor = (): AudioCtor | undefined => {
  const g = globalThis as unknown as { AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor }
  return g.AudioContext ?? g.webkitAudioContext
}

/** One short beep per reading while on. `enable` must be called from a tap (browsers refuse sound before a gesture). */
export class Tone {
  on = false
  private ctx: AudioContext | null = null

  supported(): boolean {
    return ctor() !== undefined
  }

  enable() {
    const C = ctor()
    if (!C || this.on) return
    try {
      this.ctx = new C()
      void this.ctx.resume?.()
      this.on = true
    } catch {
      this.ctx = null
    }
  }

  disable() {
    this.on = false
    const c = this.ctx
    this.ctx = null
    void c?.close?.()
  }

  beep(margin: number | null | undefined, ms = 160) {
    const c = this.ctx
    if (!this.on || !c) return
    const osc = c.createOscillator()
    const gain = c.createGain()
    osc.type = margin === null || margin === undefined ? 'square' : 'sine'
    osc.frequency.value = toneHz(margin)
    const t = c.currentTime
    gain.gain.setValueAtTime(0.0001, t)
    gain.gain.linearRampToValueAtTime(0.2, t + 0.02)
    gain.gain.exponentialRampToValueAtTime(0.0001, t + ms / 1000)
    osc.connect(gain)
    gain.connect(c.destination)
    osc.start(t)
    osc.stop(t + ms / 1000 + 0.02)
  }
}
