# usage-meter

A Claude Code mod that keeps your usage in view:

- **Bars above the prompt**: 5-hour session, weekly and per-model limits, plus context, with reset countdowns.
- **`/limits` pane**: each limit with its pace ("at 12%/h: full in ~1h 20m, 40m before reset"), context, session cost and tokens by model.
- **Alerts** at 75%, 90% and 100% of any window, once per reset period.
- **Compact now** button once context passes 80%.

Limit readings arrive with the first reply on a subscription plan.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install usage-meter --marketplace STR0UDY/claude-usage-meter
```

Answer `y` to add the marketplace, then pick a scope (user is first).

From a shell:

```
claude plugin install usage-meter --marketplace STR0UDY/claude-usage-meter
```

In the desktop app: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `STR0UDY/claude-usage-meter`, then **Add plugin**.
