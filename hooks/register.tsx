import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

const isRewriting = atom({ plugin: 'prompt-bar', key: 'isRewriting' } as const, false)
const original = atom({ plugin: 'prompt-bar', key: 'original' } as const, null)

const lastRequestAt = atom({ plugin: 'prompt-bar', key: 'lastRequestAt' } as const, null)

const HOUR = 3_600_000

const SYSTEM = `You rewrite a draft prompt that a person is about to send to a coding agent.
Return a stronger, more ambitious version of it: state the goal and why it matters, what excellent looks like, the constraints, and how the result should be verified.
Rules:
- Keep the person's intent, language, and every concrete detail (names, paths, numbers, code, links).
- Keep placeholders such as [Pasted text #1] or [Image #1] and @mentions exactly as written.
- Do not invent facts about their project. Where something is unknown, tell the agent to find it out.
- Be as long as the task deserves, and no longer.
- Do not answer or carry out the draft.
Reply with the rewritten prompt only: no preamble, no quotes, no code fence.`

async function rewrite($: EngineInterface) {
  const { text: draft } = await $.prompt.read()

  if (draft.trim() === '') {
    $.ui.toast('Master prompt: no draft to read in the prompt box.')

    return
  }

  if (/^\s*[/!]/.test(draft)) {
    $.ui.toast('Master prompt: commands are left as they are.')

    return
  }

  await update($, isRewriting, () => true)

  try {
    const reply = await $.model.complete({
      model: await $.session.model(),
      system: SYSTEM,
      prompt: `<draft>\n${draft}\n</draft>`,
      maxTokens: 8000,
      timeoutMs: 120_000,
    })

    if (!reply.isAnswered) {
      $.ui.toast(`Master prompt failed (${reply.reason}). Your draft is unchanged.`)

      return
    }

    const better = reply.text.trim()

    // Never overwrite what was typed while the model was working.
    const isUntouched = (await $.prompt.read()).text === draft

    if (isUntouched && (await $.prompt.fill({ text: better })).isFilled) {
      await update($, original, () => draft)

      return
    }

    const { isCopied } = await $.ui.copy({ text: better })
    $.ui.toast(
      isCopied
        ? 'Prompt box not replaced. The rewrite is on your clipboard.'
        : 'Prompt box not replaced, and the clipboard refused the rewrite.',
    )
  } catch (error) {
    $.ui.toast(`Master prompt failed: ${String(error)}`)
  } finally {
    await update($, isRewriting, () => false)
  }
}

async function undo($: EngineInterface) {
  const draft = await read($, original)

  if (draft !== null && (await $.prompt.fill({ text: draft })).isFilled) {
    await update($, original, () => null)
  }
}

const colorOf = (percent: number) =>
  percent >= 90 ? 'error' : percent >= 70 ? 'warning' : 'success'

const HEX = { success: '#3fa66a', warning: '#d99a2b', error: '#d9534f' } as const

// A circle of radius 6; the dash covers the used share of its circumference.
function ringSvg(percent: number) {
  const around = 2 * Math.PI * 6
  const used = (Math.min(percent, 100) / 100) * around

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16">` +
    `<circle cx="8" cy="8" r="6" fill="none" stroke="#888" stroke-opacity="0.3" stroke-width="3"/>` +
    (used > 0
      ? `<circle cx="8" cy="8" r="6" fill="none" stroke="${HEX[colorOf(percent)]}" stroke-width="3" ` +
        `stroke-dasharray="${used.toFixed(2)} ${around.toFixed(2)}" transform="rotate(-90 8 8)"/>`
      : '') +
    `</svg>`
  )
}

const glyphOf = (percent: number) => '○◔◑◕●'[Math.min(4, Math.round(percent / 25))]

export const register: Register = on => {
  // Guards against a second press before the first redraw.
  let isBusy = false

  on('session.start', async ($, e, next) => {
    // A reload mid-rewrite would otherwise leave the button stuck.
    await update($, isRewriting, () => false)
    // Redraws the minutes left; reads figures only, no model call.
    $.clock.every(15_000, () => $.ui.invalidate('ui.render'))

    return next(e)
  })

  on('session.measure', ($, e, next) => {
    $.ui.invalidate('ui.render')

    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    const result = yield* next(e)

    if (e.agentId === undefined) {
      const now = await $.clock.now()
      await update($, lastRequestAt, () => now)
    }

    return result
  })

  on('prompt.submit', async ($, e, next) => {
    await update($, original, () => null)

    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) {
      return next(e)
    }

    // 'summary' estimates locally and sends no request.
    const { context, rateLimits, promptCache } = await $.session.usage({ breakdown: 'summary' })
    const now = await $.clock.now()
    const busy = await read($, isRewriting)
    const canUndo = (await read($, original)) !== null
    const { Box, Button, Text } = $.ui.resolve(e)

    const limit = (kind: string) => rateLimits.find(l => l.kind === kind)?.percentUsed
    // Measured as the app's context card is: against the auto-compact window,
    // which can be far smaller than the model's `context.window`. Right after a
    // compaction no response has counted the tokens yet, so the estimate stands in.
    const { breakdown } = context
    const filled = breakdown && ((context.tokens ?? breakdown.totalTokens) / breakdown.rawMaxTokens) * 100

    const gauges = [
      ['context', filled],
      ['5h', limit('five_hour')],
      ['7d', limit('seven_day')],
    ] as const

    // Claude Code's own expiry. Versions before 2.1.335 may not report it:
    // there, one hour after the last request.
    const last = await read($, lastRequestAt)
    const expiresAt = promptCache ? promptCache.expiresAt : last === null ? 0 : last + HOUR
    const msLeft = (expiresAt ?? 0) - now

    const ring = (percent: number | undefined) => {
      if (e.surface === 'desktop' || e.surface === 'vscode') {
        const { Svg } = $.ui.resolve(e)

        return <Svg source={ringSvg(percent ?? 0)} alt="usage ring" width={16} height={16} />
      }

      return percent === undefined ? (
        <Text dimColor>○</Text>
      ) : (
        <Text color={colorOf(percent)}>{glyphOf(percent)}</Text>
      )
    }

    return (
      <Box flexDirection="row" flexWrap="wrap" columnGap={3} alignItems="center">
        {gauges.map(([name, percent]) => (
          <Box key={name} flexDirection="row" columnGap={1} alignItems="center">
            {ring(percent)}
            <Text>
              {name} {percent === undefined ? '–' : `${Math.round(percent)}%`}
            </Text>
          </Box>
        ))}
        {msLeft > 0 ? (
          <Text color="success">cache warm {Math.ceil(msLeft / 60_000)}m</Text>
        ) : (
          <Text dimColor>cache cold</Text>
        )}
        <Button
          key="master"
          label={busy ? 'Rewriting…' : 'Master prompt'}
          onPress={async () => {
            if (isBusy) {
              return
            }

            isBusy = true

            try {
              await rewrite($)
            } finally {
              isBusy = false
            }
          }}
        />
        {canUndo && !busy ? <Button key="undo" label="Undo" onPress={() => undo($)} /> : null}
      </Box>
    )
  })
}
