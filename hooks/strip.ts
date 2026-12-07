// The usage strip above the input box, drawn as one SVG on desktop.

export type Card = { key: string; name: string; pct: number; note: string; isInfo?: boolean }

const CARD_W = 172
const GAP = 12
const H = 38

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// Mid-tones that read on both the light and dark themes: the app's theme and
// the OS colour scheme can disagree, so nothing here depends on either.
const STYLE = `
  .label { fill: #8c8c8c; font: 600 11px system-ui, -apple-system, "Segoe UI", sans-serif; letter-spacing: .02em; }
  .note  { fill: #8c8c8c; font: 400 10.5px system-ui, -apple-system, "Segoe UI", sans-serif; opacity: .85; }
  .pct   { font: 700 12px system-ui, -apple-system, "Segoe UI", sans-serif; font-variant-numeric: tabular-nums; }
  .track { fill: #8c8c8c; fill-opacity: .25; }
  .info  { fill: #7c9fd4; } .ok { fill: #3fb27f; } .warn { fill: #e3a33b; } .bad { fill: #e5625d; }
`

const cls = (pct: number, isInfo?: boolean) => (isInfo && pct < 85 ? 'info' : pct >= 90 ? 'bad' : pct >= 75 ? 'warn' : 'ok')

export const stripSvg = (cards: readonly Card[], maxWidth: number): { source: string; width: number; height: number } => {
  // As many cards per row as fit, wrapping onto a second row if needed.
  const perRow = Math.max(1, Math.min(cards.length, Math.floor((maxWidth + GAP) / (CARD_W + GAP))))
  const rows = Math.ceil(cards.length / perRow)
  const width = perRow * CARD_W + (perRow - 1) * GAP
  const height = rows * H + (rows - 1) * 8

  const body = cards
    .map((c, i) => {
      const x = (i % perRow) * (CARD_W + GAP)
      const y = Math.floor(i / perRow) * (H + 8)
      const pct = Math.max(0, Math.min(100, c.pct))
      const fill = Math.max(pct > 0 ? 3 : 0, Math.round((pct / 100) * CARD_W))
      return `<g transform="translate(${x},${y})">
  <text class="label" x="0" y="11">${esc(c.name)}</text>
  <text class="pct ${cls(c.pct, c.isInfo)}" x="${CARD_W}" y="11" text-anchor="end">${Math.round(c.pct)}%</text>
  <rect class="track" x="0" y="17" width="${CARD_W}" height="6" rx="3"/>
  <rect class="${cls(c.pct, c.isInfo)}" x="0" y="17" width="${fill}" height="6" rx="3"/>
  ${c.note ? `<text class="note" x="0" y="34">${esc(c.note)}</text>` : ''}
</g>`
    })
    .join('\n')

  return {
    source: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><style>${STYLE}</style>${body}</svg>`,
    width,
    height,
  }
}
