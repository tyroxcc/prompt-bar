import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

const BAND = {
  plugin: 'prompt-bar',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 100,
    scroll: { offset: 0, bodyRows: 10 },
    view: {},
  },
} as const

const HOUR = 3_600_000
const SURFACES = ['terminal', 'desktop'] as const

// Stands for the engine: usage figures, a prompt box and a model.
function engine(on: On, draft: string, during?: (box: { text: string }) => void) {
  const box = { text: draft }
  const calls = { model: 0, copied: '' }

  on('session.usage', () => ({
    value: {
      startedAt: 0,
      // Real figures: 18% of the model's window, 46% of the auto-compact window.
      context: {
        window: 1_000_000,
        tokens: 183_748,
        percent: 18,
        breakdown: { totalTokens: 183_748, rawMaxTokens: 400_000 } as never,
      },
      rateLimits: [
        { kind: 'five_hour', percentUsed: 73.5 },
        { kind: 'seven_day', percentUsed: 12 },
      ],
      promptCache: { isWarm: true, expiresAt: HOUR, ttl: '1h' as const },
    },
  }))
  on('session.model', () => ({ value: 'claude-test' }))
  on('prompt.read', () => ({ value: { text: box.text, cursor: box.text.length } }))
  on('prompt.fill', (_, e) => {
    box.text = e.text

    return { isFilled: true }
  })
  on('model.complete', () => {
    calls.model += 1
    during?.(box)

    return {
      value: {
        isAnswered: true as const,
        text: 'STRONGER',
        usage: {
          input_tokens: 1,
          output_tokens: 1,
          cache_creation_input_tokens: 0,
          cache_read_input_tokens: 0,
        },
      },
    }
  })
  on('ui.copy', (_, e) => {
    calls.copied = e.text

    return { value: { isCopied: true as const } }
  })
  on('ui.toast', () => ({ value: undefined }))

  return { box, calls }
}

for (const surface of SURFACES) {
  test(`${surface}: shows the figures, counts the cache down, calls no model`, async ($, on) => {
    const clock = mock.clock(on, { now: 0 })
    const { calls } = engine(on, '')

    let ui = await $.ui.mount({ ...BAND, surface })
    expect(await ui.find({ type: 'Text', text: /context 46%/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /5h 74%/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /7d 12%/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /cache warm 60m/ })).toBeDefined()
    await ui.unmount()

    await clock.advance(HOUR + 1)
    ui = await $.ui.mount({ ...BAND, surface })
    expect(await ui.find({ type: 'Text', text: /cache cold/ })).toBeDefined()
    expect(calls.model).toBe(0)
    await ui.unmount()
  })

  test(`${surface}: Master prompt rewrites the draft, Undo restores it`, async ($, on) => {
    mock.clock(on, { now: 0 })
    const { box, calls } = engine(on, 'fix the bug')
    const ui = await $.ui.mount({ ...BAND, surface })

    await ui.press({ key: 'master' })
    expect(box.text).toBe('STRONGER')
    expect(calls.model).toBe(1)

    await ui.press({ key: 'undo' })
    expect(box.text).toBe('fix the bug')
    await ui.unmount()
  })
}

test('an empty box or a command makes no model call', async ($, on) => {
  mock.clock(on, { now: 0 })
  const { box, calls } = engine(on, '')
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })

  await ui.press({ key: 'master' })
  box.text = '/help'
  await ui.press({ key: 'master' })
  expect(calls.model).toBe(0)
  expect(box.text).toBe('/help')
  await ui.unmount()
})

test('typing during the rewrite is kept; the rewrite goes to the clipboard', async ($, on) => {
  mock.clock(on, { now: 0 })
  const { box, calls } = engine(on, 'fix the bug', b => {
    b.text = 'fix the bug today'
  })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  await ui.press({ key: 'master' })
  expect(box.text).toBe('fix the bug today')
  expect(calls.copied).toBe('STRONGER')
  await ui.unmount()
})

test('without a cache figure, warm for an hour after the last request', async ($, on) => {
  const clock = mock.clock(on, { now: 0 })
  on('session.usage', () => ({
    value: { startedAt: 0, context: { window: 200_000 }, rateLimits: [] },
  }))
  const step = { turnId: 't', index: 0 }
  on('turn.step', async function* () {
    return { ...step, answer: '', toolUses: [], stopReason: 'end_turn' as const }
  })

  for await (const _ of $.turn.step({ ...step, model: 'claude-test', messageCount: 1 })) {
  }

  await clock.advance(10 * 60_000)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /cache warm 50m/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /context –/ })).toBeDefined()
  await ui.unmount()
})

// Growth, a compaction (no counted tokens yet) and a switch to a smaller window.
for (const [name, tokens, estimate, window, shown] of [
  ['early', 88_468, 88_000, 400_000, 22],
  ['grown', 183_748, 183_000, 400_000, 46],
  ['just compacted', undefined, 60_000, 400_000, 15],
  ['smaller model', 183_748, 183_000, 200_000, 92],
] as const) {
  test(`context ${name}: ${shown}%`, async ($, on) => {
    mock.clock(on, { now: 0 })
    on('session.usage', () => ({
      value: {
        startedAt: 0,
        context: {
          window: 1_000_000,
          tokens,
          breakdown: { totalTokens: estimate, rawMaxTokens: window } as never,
        },
        rateLimits: [],
      },
    }))
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    expect(await ui.find({ type: 'Text', text: new RegExp(`context ${shown}%`) })).toBeDefined()
    await ui.unmount()
  })
}
