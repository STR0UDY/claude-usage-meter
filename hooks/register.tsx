import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, SessionContextUsage, SessionCost, SessionRateLimit } from 'claude-code'

import type { ModelTokens, Pace, Snap } from '../types'
import { bar, dur, k, label, modelLabel, outlook, pace, resetText, tone } from './lib'
import type { Sample } from './lib'
import { stripSvg } from './strip'
import type { Card } from './strip'

const cap1 = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)
const cardLabel = (kind: string) =>
  kind === 'five_hour' ? 'Session (5h)' : kind === 'seven_day' ? 'Weekly' : label(kind).replace(' · ', ' – ')

const PANE = 'usage-meter'
const snap = atom({ plugin: 'usage-meter', key: 'snap' } as const, null)
const models = atom({ plugin: 'usage-meter', key: 'models' } as const, {})

// Kept across sessions so pace has history the moment a new session starts.
const SAMPLES = 'samples'
const ALERTED = 'alerted'
const THRESHOLDS = [75, 90, 100]
const COMPACT_AT = 80

const order = (kind: string) => (kind === 'five_hour' ? 0 : kind === 'seven_day' ? 1 : kind.startsWith('seven_day_') ? 2 : 3)

async function measure(
  $: EngineInterface,
  rateLimits: readonly SessionRateLimit[],
  context: SessionContextUsage,
  cost: SessionCost | undefined,
) {
  const now = await $.clock.now()
  const limits = [...rateLimits].sort((a, b) => order(a.kind) - order(b.kind))

  const stored = ((await $.store.get(SAMPLES)) as Sample[] | undefined) ?? []
  const samples = [...stored, ...limits.map(l => ({ kind: l.kind, resetsAt: l.resetsAt, pct: l.percentUsed, t: now }))]
    .filter(s => now - s.t <= 8 * 24 * 3_600_000)
    .slice(-500)
  if (limits.length > 0) await $.store.set(SAMPLES, samples)

  const paces: Record<string, Pace> = {}
  for (const l of limits) {
    const p = pace(samples, l, now)
    if (p) paces[l.kind] = p
  }

  const next: Snap = {
    at: now,
    limits,
    pace: paces,
    contextPercent: context.percent,
    contextTokens: context.tokens,
    contextWindow: context.window,
    usd: cost?.usd,
  }
  await update($, snap, () => next)

  // The bars above the prompt carry the percentages; the line under it keeps the cost.
  $.ui.status(cost ? `$${cost.usd.toFixed(2)} this session · /limits for details` : undefined)

  // One alert per window, per threshold, per reset period, even across sessions.
  const alerted = ((await $.store.get(ALERTED)) as string[] | undefined) ?? []
  const fresh: string[] = []
  for (const l of limits) {
    const crossed = THRESHOLDS.filter(t => l.percentUsed >= t).pop()
    if (crossed === undefined) continue
    const id = `${l.kind}|${l.resetsAt ?? ''}|${crossed}`
    if (alerted.includes(id)) continue
    fresh.push(id)
    const when = resetText(l.resetsAt, now)
    const text =
      crossed >= 100
        ? `${label(l.kind)} limit reached${when ? `, ${when}` : ''}.`
        : `${label(l.kind)} at ${Math.round(l.percentUsed)}%${when ? `, ${when}` : ''}. ${outlook(l, paces[l.kind], now).text}.`
    if (crossed >= 90) {
      const sent = await $.ui.notify(text, { title: 'Claude usage' })
      if (!sent.isSent) $.ui.toast(text)
    } else {
      $.ui.toast(text)
    }
  }
  if (fresh.length) await $.store.set(ALERTED, [...alerted, ...fresh].slice(-200))
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'limits', description: 'Usage: 5-hour, weekly and per-model limits, pace, context and cost' })
    const result = await next(e)
    const u = await $.session.usage()
    await measure($, u.rateLimits, u.context, u.cost)
    return result
  })

  on('command.run', { command: 'limits' }, async $ => {
    const u = await $.session.usage()
    await measure($, u.rateLimits, u.context, u.cost)
    await $.ui.open({ id: PANE, title: 'Usage' })
    return { text: 'Usage pane opened.' }
  })

  on('session.measure', async ($, e, next) => {
    await measure($, e.rateLimits, e.context, e.cost)
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const u = e.usage
    if (u) {
      const name = modelLabel(u.model)
      await update($, models, (m): ModelTokens => {
        const was = m[name] ?? { input: 0, output: 0, cached: 0 }
        return {
          ...m,
          [name]: {
            input: was.input + u.input_tokens + u.cache_creation_input_tokens,
            output: was.output + u.output_tokens,
            cached: was.cached + u.cache_read_input_tokens,
          },
        }
      })
    }
    return next(e)
  })

  // Bars above the input box. Whatever other mods draw there (turn-pulse's
  // timer) comes from next(e) and sits underneath, so both show.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey || e.props.view.agentId !== undefined) return next(e)
    const s = await read($, snap)
    const beneath = await next(e)
    if (s === null || (s.limits.length === 0 && s.contextPercent === undefined)) return beneath

    const now = await $.clock.now()
    const cards: Card[] = [
      ...s.limits.map(l => ({
        key: l.kind,
        name: cardLabel(l.kind),
        pct: l.percentUsed,
        note: cap1(resetText(l.resetsAt, now).replace(/\s*\(.*\)$/, '')),
      })),
      ...(s.contextPercent !== undefined
        ? [{ key: 'ctx', name: 'Context', isInfo: true, pct: s.contextPercent, note: `${k(s.contextTokens ?? 0)} of ${k(s.contextWindow)}` }]
        : []),
    ]

    const ctx = s.contextPercent ?? 0
    const nudge = () => {
      if (ctx < COMPACT_AT) return ''
      const { Box, Text, Button } = $.ui.resolve(e)
      return (
        <Box key="compact" flexDirection="row" alignItems="center" gap={1}>
          <Text color={ctx >= 90 ? 'error' : 'warning'}>Context {Math.round(ctx)}% full. Compacting keeps replies fast and on track.</Text>
          <Button
            key="compact-now"
            label="Compact now"
            variant="primary"
            onPress={async () => {
              const r = await $.session.compact()
              if ('skip' in r) $.ui.toast(`Compact skipped: ${r.skip}`)
            }}
          />
        </Box>
      )
    }

    if (e.surface === 'desktop' || e.surface === 'vscode') {
      const { Box, Svg } = $.ui.resolve(e)
      // Cells to CSS pixels, roughly, for the code font the surface measures in.
      const strip = stripSvg(cards, Math.max(200, e.props.bodyColumns * 7.5))
      const alt = cards.map(c => `${c.name} ${Math.round(c.pct)}%`).join(', ')
      return (
        <Box flexDirection="column">
          <Svg source={strip.source} alt={alt} width={strip.width} height={strip.height} />
          {nudge()}
          {beneath}
        </Box>
      )
    }

    // Terminal: one quiet line, thin bars.
    const { Box, Text } = $.ui.resolve(e)
    const BAR = 8
    return (
      <Box flexDirection="column">
        <Text>
          {cards.map((c, i) => {
            const filled = Math.round((Math.min(100, c.pct) / 100) * BAR)
            return (
              <Text key={`t-${c.key}`}>
                {i > 0 ? <Text dimColor>{'   '}</Text> : ''}
                <Text dimColor>{c.name} </Text>
                <Text color={tone(c.pct)}>{'━'.repeat(filled)}</Text>
                <Text dimColor>{'─'.repeat(BAR - filled)}</Text>
                <Text color={tone(c.pct)}> {Math.round(c.pct)}%</Text>
              </Text>
            )
          })}
        </Text>
        {nudge()}
        {beneath}
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const s = await read($, snap)
    const byModel = await read($, models)
    const now = await $.clock.now()
    const cols = e.props.bodyColumns
    const labelW = 22
    const barW = Math.max(8, Math.min(30, cols - labelW - 8))

    const meter = (name: string, pct: number, right: string, key: string) => {
      const [on_, off] = bar(pct, barW)
      return (
        <Box key={key} flexDirection="row">
          <Box width={labelW}>
            <Text bold wrap="truncate-end">{name}</Text>
          </Box>
          <Text color={tone(pct)}>{on_}</Text>
          <Text dimColor>{off}</Text>
          <Text bold color={tone(pct)}> {String(Math.round(pct)).padStart(3)}%</Text>
          <Text dimColor>  {right}</Text>
        </Box>
      )
    }

    const models_ = Object.entries(byModel).sort((a, b) => b[1].input + b[1].output - (a[1].input + a[1].output))

    return (
      <Box flexDirection="column">
        <Text bold>Limits</Text>
        {(s === null || s.limits.length === 0) && (
          <Text dimColor>No limit readings yet. They arrive with the first reply on a subscription plan.</Text>
        )}
        {s?.limits.map(l => {
          const o = outlook(l, s.pace[l.kind], now)
          return (
            <Box key={l.kind} flexDirection="column" marginBottom={1}>
              {meter(label(l.kind), l.percentUsed, resetText(l.resetsAt, now), `m-${l.kind}`)}
              <Box paddingLeft={labelW}>
                <Text color={o.tone === 'subtle' ? 'subtle' : o.tone}>{o.text}</Text>
              </Box>
            </Box>
          )
        })}

        <Text bold>This session</Text>
        {s?.contextPercent !== undefined &&
          meter('Context', s.contextPercent, `${k(s.contextTokens ?? 0)} / ${k(s.contextWindow)}`, 'ctx')}
        {s?.usd !== undefined && (
          <Box flexDirection="row">
            <Box width={labelW}>
              <Text bold>Cost</Text>
            </Box>
            <Text>${s.usd.toFixed(2)}</Text>
          </Box>
        )}
        {models_.length > 0 && (
          <Box flexDirection="column" marginTop={1}>
            <Text bold>Tokens by model</Text>
            {models_.map(([name, t]) => {
              const all = t.input + t.cached
              const hit = all > 0 ? Math.round((t.cached / all) * 100) : 0
              return (
                <Box key={`model-${name}`} flexDirection="row">
                  <Box width={labelW}>
                    <Text>{name}</Text>
                  </Box>
                  <Text>
                    {k(all)} in · {k(t.output)} out <Text dimColor>· {hit}% from cache</Text>
                  </Text>
                </Box>
              )
            })}
          </Box>
        )}
        <Box marginTop={1} flexDirection="row">
          <Text dimColor>Updated {s ? dur(now - s.at) + ' ago' : 'never'}  </Text>
          <Button
            key="refresh"
            label="Refresh"
            onPress={async () => {
              const u = await $.session.usage()
              await measure($, u.rateLimits, u.context, u.cost)
            }}
          />
        </Box>
      </Box>
    )
  })
}
