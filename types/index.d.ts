export type Limit = { kind: string; percentUsed: number; resetsAt?: string }

/** Where a window is heading at the current rate of use. */
export type Pace = { perHour: number; hitsFullAt?: number }

export type Snap = {
  at: number
  limits: Limit[]
  pace: Record<string, Pace>
  contextPercent?: number
  contextTokens?: number
  contextWindow: number
  usd?: number
}

export type ModelTokens = Record<string, { input: number; output: number; cached: number }>

declare module 'claude-code' {
  interface PluginState {
    'usage-meter': { snap: Snap | null; models: ModelTokens }
  }
}
