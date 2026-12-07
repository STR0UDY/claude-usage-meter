import { describe, expect, mock, test } from 'claude-code/testing'

import { label, modelLabel, outlook, pace, resetText } from '../hooks/lib'

const HOUR = 3_600_000
const NOW = Date.parse('2026-10-14T12:00:00Z')
const RESET_5H = new Date(NOW + 2 * HOUR).toISOString()

describe('labels', () => {
  test('names windows and models the way people say them', () => {
    expect(label('five_hour')).toBe('Session · 5h')
    expect(label('seven_day')).toBe('Weekly · all models')
    expect(label('seven_day_fable')).toBe('Weekly · Fable')
    expect(modelLabel('claude-fable-5-1')).toBe('Fable 5.1')
    expect(modelLabel('claude-opus-5-5-20261001')).toBe('Opus 5.5')
  })

  test('short resets count down, far ones name the day', () => {
    expect(resetText(RESET_5H, NOW)).toBe('resets in 2h 00m')
    expect(resetText(new Date(NOW + 50 * HOUR).toISOString(), NOW)).toContain('(2d 2h)')
  })
})

describe('pace', () => {
  const limit = { kind: 'five_hour', percentUsed: 60, resetsAt: RESET_5H }

  test('warns when the current rate runs out before the reset', () => {
    // 30% -> 60% in the last hour: 30%/h, full in ~80m, reset in 120m.
    const p = pace([{ kind: 'five_hour', resetsAt: RESET_5H, pct: 30, t: NOW - HOUR }], limit, NOW)
    expect(Math.round(p?.perHour ?? 0)).toBe(30)
    const o = outlook(limit, p, NOW)
    expect(o.text).toContain('full in ~1h 20m')
    expect(o.tone).not.toBe('success')
  })

  test('says on track when the rate fits inside the window', () => {
    const p = pace([{ kind: 'five_hour', resetsAt: RESET_5H, pct: 55, t: NOW - HOUR }], limit, NOW)
    const o = outlook(limit, p, NOW)
    expect(o.text).toContain('~70% by reset')
    expect(o.tone).toBe('success')
  })

  test('ignores samples from an earlier window', () => {
    const p = pace([{ kind: 'five_hour', resetsAt: 'earlier', pct: 5, t: NOW - HOUR }], limit, NOW)
    expect(p).toBeUndefined()
  })
})

test('the pane draws every window it is given, on desktop and terminal', async ($, on) => {
  const clock = mock.clock(on)
  await clock.set(NOW)
  mock.store(on)
  on('session.measure', ($, e) => ({ changed: e.changed }))
  on('ui.notify', () => ({ value: { isSent: false, reason: 'no-surface' } }) as never)

  await $.session.measure({
    context: { window: 200_000, tokens: 88_000, percent: 44 },
    rateLimits: [
      { kind: 'five_hour', percentUsed: 62, resetsAt: RESET_5H },
      { kind: 'seven_day', percentUsed: 27 },
      { kind: 'seven_day_fable', percentUsed: 41 },
    ],
    cost: { usd: 4.12 },
    changed: ['context', 'rateLimits', 'cost'],
  })

  for (const surface of ['desktop', 'terminal'] as const) {
    const ui = await $.ui.mount({
      plugin: 'usage-meter',
      surface,
      component: 'Pane',
      requestId: 'usage-meter',
      props: { title: 'Usage', isFocused: false, bodyColumns: 80, placement: 'dock' } as never,
      viewport: { columns: 100, rows: 40 } as never,
    })
    expect(await ui.find({ text: /Weekly · Fable/ })).toBeDefined()
    expect(await ui.find({ text: /Session · 5h/ })).toBeDefined()
    expect(await ui.find({ text: /\$4\.12/ })).toBeDefined()
    await ui.unmount()
  }
})

test('bars sit above the input box, and keep what other mods draw there', async ($, on) => {
  const clock = mock.clock(on)
  await clock.set(NOW)
  mock.store(on)
  on('session.measure', ($, e) => ({ changed: e.changed }))
  on('ui.notify', () => ({ value: { isSent: false, reason: 'no-surface' } }) as never)
  on('ui.status', () => ({ value: undefined }) as never)
  // Stands in for another mod's row beneath this one.
  on('ui.render', { component: 'AbovePrompt' }, ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text key="other">other mod row</Text>
  })

  await $.session.measure({
    context: { window: 200_000, tokens: 88_000, percent: 44 },
    rateLimits: [
      { kind: 'five_hour', percentUsed: 62, resetsAt: RESET_5H },
      { kind: 'seven_day_fable', percentUsed: 41 },
    ],
    cost: { usd: 1 },
    changed: ['context', 'rateLimits', 'cost'],
  })

  for (const surface of ['desktop', 'terminal'] as const) {
    const ui = await $.ui.mount({
      plugin: 'usage-meter',
      surface,
      component: 'AbovePrompt',
      props: { hasSurvey: false, isWorking: false, maxRows: 10, bodyColumns: 120, view: {} } as never,
    })
    if (surface === 'desktop') {
      const svg = await ui.find({ type: 'Svg' })
      expect(svg).toBeDefined()
      const props = (svg as unknown as { props: { source: string; alt: string } }).props
      expect(props.alt).toContain('Session (5h) 62%')
      expect(props.source).toContain('Weekly – Fable')
      expect(props.source).toContain('Resets in 2h 00m')
    } else {
      expect(await ui.find({ text: /62%/ })).toBeDefined()
    }
    expect(await ui.find({ text: /other mod row/ })).toBeDefined()
    await ui.unmount()
  }
})

test('a Compact now button shows past 80% context and compacts', async ($, on) => {
  const clock = mock.clock(on)
  await clock.set(NOW)
  mock.store(on)
  let compacted = 0
  on('session.measure', ($, e) => ({ changed: e.changed }))
  on('ui.status', () => ({ value: undefined }) as never)
  on('ui.toast', () => ({ value: undefined }) as never)
  on('session.compact', () => {
    compacted += 1
    return { skip: 'test stand-in' } as never
  })
  on('ui.render', { component: 'AbovePrompt' }, ($, e) => {
    const { Box } = $.ui.resolve(e)
    return <Box key="beneath" />
  })

  const measure = (percent: number) =>
    $.session.measure({ context: { window: 200_000, tokens: percent * 2000, percent }, rateLimits: [], changed: ['context'] })

  await measure(50)
  let ui = await $.ui.mount({ plugin: 'usage-meter', surface: 'desktop', component: 'AbovePrompt', props: { hasSurvey: false, isWorking: false, maxRows: 10, bodyColumns: 120, view: {} } as never })
  expect(await ui.find({ key: 'compact-now' })).toBeUndefined()
  await ui.unmount()

  await measure(84)
  ui = await $.ui.mount({ plugin: 'usage-meter', surface: 'desktop', component: 'AbovePrompt', props: { hasSurvey: false, isWorking: false, maxRows: 10, bodyColumns: 120, view: {} } as never })
  expect(await ui.find({ text: /Context 84% full/ })).toBeDefined()
  await ui.press({ key: 'compact-now' })
  expect(compacted).toBe(1)
  await ui.unmount()
})
