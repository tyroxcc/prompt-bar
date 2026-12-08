# prompt-bar

A Claude Code mod that adds one bar above the prompt box, in the terminal and in the Desktop app.

- Rings for context window fill (measured against the auto-compact window, as the Desktop app does) and for the 5-hour and 7-day usage limits.
- Prompt cache state: warm with the minutes left, or cold.
- **Master prompt**: rewrites your draft into a stronger prompt and puts it back in the box for you to read. **Undo** restores your draft.

The bar itself makes no model calls. Each press of Master prompt makes one call to your current model, which counts against your usage.

Usage limits appear only on a subscription login.

## Install

At the prompt of a terminal session:

```
/plugin install prompt-bar --marketplace tyroxcc/prompt-bar
```

Answer `y` to add the marketplace, then choose a scope.

From a shell:

```
claude plugin install prompt-bar --marketplace tyroxcc/prompt-bar
```

In the Desktop app: click + next to the prompt box, then Plugins, Add marketplace with `tyroxcc/prompt-bar`, then Add plugin.
