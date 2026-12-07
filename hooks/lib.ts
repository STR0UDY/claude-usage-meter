import type { Limit, Pace } from '../types'

export type Sample = { kind: string; resetsAt?: string; pct: number; t: number }
export type Tone = 'success' | 'warning' | 'error' | 'subtle'

const HOUR = 3_600_000

/** "seven_day_fable" -> "Weekly · Fable" */
export const label = (kind: string): string => {
  if (kind === 'five_hour') return 'Session · 5h'
  if (kind === 'seven_day') return 'Weekly · all models'
  if (kind === 'spend_limit') return 'Spend limit'
  const m = /^seven_day_(.+)$/.exec(kind)
  if (m?.[1]) return `Weekly · ${cap(m[1].replace(/_/g, ' '))}`
  const f = /^five_hour_(.+)$/.exec(kind)
  if (f?.[1]) return `Session · ${cap(f[1].replace(/_/g, ' '))}`
  return cap(kind.replace(/_/g, ' '))
}

/** Short form for the status line: "5h", "Wk", "Fable wk". */
export const shortLabel = (kind: string): string => {
  if (kind === 'five_hour') return '5h'
  if (kind === 'seven_day') return 'Wk'
  if (kind === 'spend_limit') return 'Spend'
  const m = /^seven_day_(.+)$/.exec(kind)
  if (m?.[1]) return `${cap(m[1])} wk`
  return kind
}

const cap = (s: string) => s.replace(/\b\w/g, c => c.toUpperCase())

/** "claude-fable-5-1" -> "Fable 5.1", "claude-opus-5-5-20261001" -> "Opus 5.5" */
export const modelLabel = (id: string): string => {
  const parts = id.replace(/^claude-/, '').replace(/-\d{8}$/, '').replace(/\[.*\]$/, '').split('-')
  const [family, ...ver] = parts
  return family ? `${cap(family)}${ver.length ? ' ' + ver.join('.') : ''}` : id
}

export const tone = (pct: number): Tone => (pct >= 90 ? 'error' : pct >= 75 ? 'warning' : 'success')

export const bar = (pct: number, width: number): [string, string] => {
  const filled = Math.max(0, Math.min(width, Math.round((pct / 100) * width)))
  return ['█'.repeat(filled), '░'.repeat(width - filled)]
}

export const dur = (ms: number): string => {
  const m = Math.max(0, Math.round(ms / 60_000))
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h ${String(m % 60).padStart(2, '0')}m`
  return `${Math.floor(h / 24)}d ${h % 24}h`
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** Within a day: "resets in 2h 14m". Further out: "resets Thu 09:00 (2d 3h)". */
export const resetText = (resetsAt: string | undefined, now: number): string => {
  if (!resetsAt) return ''
  const t = Date.parse(resetsAt)
  if (Number.isNaN(t)) return ''
  const left = t - now
  if (left <= 0) return 'resetting now'
  if (left < 24 * HOUR) return `resets in ${dur(left)}`
  const d = new Date(t)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `resets ${DAYS[d.getDay()]} ${hh}:${mm} (${dur(left)})`
}

/** For the band: "1h48m" within a day, "Thu" beyond. */
export const resetShort = (resetsAt: string | undefined, now: number): string => {
  if (!resetsAt) return ''
  const t = Date.parse(resetsAt)
  if (Number.isNaN(t)) return ''
  const left = t - now
  if (left <= 0) return 'now'
  if (left < 24 * HOUR) return dur(left).replace(' ', '')
  return DAYS[new Date(t).getDay()] ?? ''
}

/**
 * Rate of use from samples in the current window (same resetsAt), looking back
 * 90 minutes for the 5-hour window and a day for weekly ones. Needs 10+ minutes
 * of history and some movement before it says anything.
 */
export const pace = (samples: readonly Sample[], limit: Limit, now: number): Pace | undefined => {
  const lookback = limit.kind.startsWith('five_hour') ? 1.5 * HOUR : 24 * HOUR
  const mine = samples
    .filter(s => s.kind === limit.kind && s.resetsAt === limit.resetsAt && now - s.t <= lookback)
    .sort((a, b) => a.t - b.t)
  const first = mine[0]
  if (!first) return undefined
  const span = now - first.t
  const delta = limit.percentUsed - first.pct
  if (span < 10 * 60_000 || delta <= 0) return { perHour: 0 }
  const perHour = delta / (span / HOUR)
  return { perHour, hitsFullAt: now + ((100 - limit.percentUsed) / perHour) * HOUR }
}

/** One line on where the window is heading, and how worried to be. */
export const outlook = (limit: Limit, p: Pace | undefined, now: number): { text: string; tone: Tone } => {
  const reset = limit.resetsAt ? Date.parse(limit.resetsAt) : NaN
  if (limit.percentUsed >= 100) {
    return { text: `Limit reached${Number.isNaN(reset) ? '' : `, back in ${dur(reset - now)}`}`, tone: 'error' }
  }
  if (p === undefined) return { text: 'Pace: gathering data…', tone: 'subtle' }
  if (p.perHour <= 0) return { text: 'Pace: steady, no recent movement', tone: 'subtle' }
  const rate = `${p.perHour >= 10 ? Math.round(p.perHour) : p.perHour.toFixed(1)}%/h`
  if (p.hitsFullAt !== undefined && !Number.isNaN(reset) && p.hitsFullAt < reset) {
    const early = reset - p.hitsFullAt
    return {
      text: `At ${rate}: full in ~${dur(p.hitsFullAt - now)}, ${dur(early)} before reset`,
      tone: early > 0.25 * (reset - now) ? 'error' : 'warning',
    }
  }
  if (!Number.isNaN(reset)) {
    const atReset = Math.min(100, limit.percentUsed + p.perHour * ((reset - now) / HOUR))
    return { text: `At ${rate}: ~${Math.round(atReset)}% by reset, on track`, tone: 'success' }
  }
  return { text: `At ${rate}`, tone: 'subtle' }
}

/** 1000000 -> "1M", 339400 -> "339k", 88000 -> "88k", 1500 -> "1.5k" */
export const k = (n: number) => {
  const trim = (v: number, unit: string) => `${v >= 100 ? Math.round(v) : Number(v.toFixed(1))}${unit}`
  return n >= 1_000_000 ? trim(n / 1_000_000, 'M') : n >= 1000 ? trim(n / 1000, 'k') : String(n)
}
