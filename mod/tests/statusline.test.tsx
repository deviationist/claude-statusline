import type { AgentInfo } from 'claude-code'
import { expect, test } from 'claude-code/testing'

import { agentModel, modelLabel, rewriteStatusLine } from '../hooks/register'

const PLUGIN = 'statusline-viewed-agent'

const LINE =
  '~/.zsh [main]\x1b[0m | Opus 5.5 (xhigh) | ctx:20% | cache:59m48s | Ultra · 7d 85%'

const SONNET: AgentInfo = {
  id: 'a1',
  description: 'Test agent sonnet medium',
  type: 'general-purpose',
  status: 'completed',
  kind: 'local_agent',
  taskStatus: 'completed',
  label: 'Test agent sonnet medium',
  startTime: 0,
  cwd: '/',
  model: 'claude-sonnet-5-5',
  contextWindowSize: 1_000_000,
  tokenCount: 41_911,
  tokenSamples: [41_911],
  lastRequest: { at: 0, model: 'claude-sonnet-5-5', effort: 'medium' },
  hasRow: true,
}

// A Text may not hold escape codes: the stand-in engine draws the line without them.
function plain(text: string | null): string {
  return (text ?? '').replace(/\x1b\[[0-9;]*m/g, '')
}

function band(agentId?: string) {
  return {
    plugin: PLUGIN,
    surface: 'terminal',
    component: 'AbovePrompt',
    props: {
      hasSurvey: false,
      isCollapsed: false,
      isWorking: false,
      maxRows: 10,
      bodyColumns: 100,
      scroll: { offset: 0, bodyRows: 10 },
      view: agentId === undefined ? {} : { agentId },
    },
  } as const
}

const STATUS_LINE = {
  plugin: PLUGIN,
  surface: 'terminal',
  component: 'StatusLine',
  props: { text: LINE, isManaged: false, isWorking: false, maxRows: 5, columns: 200 },
} as const

test('the status line takes the viewed agent model, effort and ctx', async ($, on) => {
  on('agent.list', () => ({ value: [SONNET] }))
  // Stands for the engine: draws the text it is handed.
  on('ui.render', { component: 'StatusLine' }, ($, e) => {
    const { Text } = $.ui.resolve(e)

    return <Text>{plain(e.props.text)}</Text>
  })

  const viewing = await $.ui.mount(band('a1'))
  const line = await $.ui.mount(STATUS_LINE)
  expect((await line.find({ type: 'Text', text: /ctx:/ }))?.text).toBe(
    '~/.zsh [main] | Sonnet 5.5 (medium) | ctx:4% | cache:59m48s | Ultra · 7d 85%',
  )
  await line.unmount()
  await viewing.unmount()

  // Back on the main transcript, the line is the command's own again.
  const main = await $.ui.mount(band())
  const again = await $.ui.mount(STATUS_LINE)
  expect((await again.find({ type: 'Text', text: /ctx:/ }))?.text).toBe(plain(LINE))
  await again.unmount()
  await main.unmount()
})

test('an agent no longer listed leaves the line alone', async ($, on) => {
  on('agent.list', () => ({ value: [] }))
  on('ui.render', { component: 'StatusLine' }, ($, e) => {
    const { Text } = $.ui.resolve(e)

    return <Text>{plain(e.props.text)}</Text>
  })

  const viewing = await $.ui.mount(band('a1'))
  const line = await $.ui.mount(STATUS_LINE)
  expect((await line.find({ type: 'Text', text: /ctx:/ }))?.text).toBe(plain(LINE))
  await line.unmount()
  await viewing.unmount()
})

test('the rewrite swaps only the model and ctx segments', async () => {
  expect(rewriteStatusLine(LINE, SONNET)).toBe(
    '~/.zsh [main]\x1b[0m | Sonnet 5.5 (medium) | ctx:4% | cache:59m48s | Ultra · 7d 85%',
  )
  // Without the ctx segment there is nothing to anchor on.
  const noCtx = '~/.zsh [main]\x1b[0m | Opus 5.5 (xhigh) | cache:59m48s'
  expect(rewriteStatusLine(noCtx, SONNET)).toBe(noCtx)
  // A model with no effort parameter.
  const haiku: AgentInfo = { ...SONNET, model: 'claude-haiku-5-5', lastRequest: { at: 0, model: 'claude-haiku-5-5' } }
  expect(rewriteStatusLine(LINE, haiku)).toContain(' | Haiku 5.5 | ctx:4% ')
  // No window known: tokens in thousands.
  expect(rewriteStatusLine(LINE, { ...SONNET, contextWindowSize: undefined })).toContain(' | ctx:42k ')
})

test('effort: the request sent it, else the setting before any request', async () => {
  expect(agentModel(SONNET)).toBe('Sonnet 5.5 (medium)')
  // The model dropped the effort: none is shown, not the setting.
  expect(agentModel({ ...SONNET, effort: 'high', lastRequest: { at: 0, model: 'claude-sonnet-5-5' } })).toBe('Sonnet 5.5')
  expect(agentModel({ ...SONNET, effort: 'high', lastRequest: undefined })).toBe('Sonnet 5.5 (high)')
})

test('model ids turn into display names', async () => {
  expect(modelLabel('claude-opus-5-5')).toBe('Opus 5.5')
  expect(modelLabel('claude-opus-5-5[1m]')).toBe('Opus 5.5')
  expect(modelLabel('claude-fable-5-2')).toBe('Fable 5.2')
  expect(modelLabel('claude-sonnet-4-5-20250929')).toBe('Sonnet 4.5')
  expect(modelLabel('claude-opus-4-20250514')).toBe('Opus 4')
  expect(modelLabel('claude-3-5-sonnet-20241022')).toBe('claude-3-5-sonnet-20241022')
})
