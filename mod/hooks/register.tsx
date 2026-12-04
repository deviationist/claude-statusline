// While an agent's transcript is on screen (picked from the tasks list), the
// status line still describes the main session: Claude Code hands the
// statusLine command no viewed-agent field (anthropics/claude-code#83512).
// This mod rewrites the status line's model, effort and ctx segments with the
// viewed agent's own values. On the main transcript the line is unchanged.
//
// The StatusLine site is not told which transcript is on screen, but the band
// above the prompt (and the fullscreen underlay) is: those hooks record the
// view, draw nothing of their own, and the StatusLine hook reads it.
import type { AgentInfo, Register, Timer } from 'claude-code'

// How often the timer looks for work, and how often the line is redrawn while
// an agent is viewed so its ctx keeps up (Claude Code samples an agent's
// tokens about every five seconds).
const TICK_MS = 1000
const AGENT_REDRAW_MS = 5000

// claude-<family>-<major>[-<minor>][-<yyyymmdd>][[<window>]]
const MODEL_ID = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(?:\[[^\]]*\])?$/

// statusline-command.sh prints " | <model> (<effort>) | ctx:<n>%": the model
// segment is the one right before ctx. Both segments must be on.
const MODEL_AND_CTX = / \| [^|\x1b]+? \| ctx:\d+%/

// "claude-opus-5-5" -> "Opus 5.5". An id of another shape is shown as it is.
export function modelLabel(id: string): string {
  const match = MODEL_ID.exec(id)
  const family = match?.[1]
  const major = match?.[2]
  if (family === undefined || major === undefined) {
    return id
  }
  const minor = match?.[3]
  const version = minor === undefined ? major : `${major}.${minor}`

  return `${family.charAt(0).toUpperCase()}${family.slice(1)} ${version}`
}

// "Sonnet 5.5 (medium)". `model` follows a fallback and `contextWindowSize` is
// its window, so the model comes from it. A request's effort is what was
// really sent (a model may cap or drop the setting); before the first
// request, the setting is all there is.
export function agentModel(agent: AgentInfo): string | undefined {
  const model = agent.model ?? agent.lastRequest?.model
  if (model === undefined) {
    return undefined
  }
  const effort =
    agent.lastRequest === undefined ? agent.effort : agent.lastRequest.effort

  return effort === undefined ? modelLabel(model) : `${modelLabel(model)} (${effort})`
}

// "ctx:4%", or "ctx:96k" where the window is unknown.
export function agentCtx(agent: AgentInfo): string {
  const window = agent.contextWindowSize

  return window !== undefined && window > 0
    ? `ctx:${Math.round((agent.tokenCount / window) * 100)}%`
    : `ctx:${Math.round(agent.tokenCount / 1000)}k`
}

// The status line with the agent's model, effort and ctx in place of the main
// session's; unchanged where the segments are not found.
export function rewriteStatusLine(text: string, agent: AgentInfo): string {
  const model = agentModel(agent)
  if (model === undefined) {
    return text
  }

  return text.replace(MODEL_AND_CTX, ` | ${model} | ${agentCtx(agent)}`)
}

export const register: Register = on => {
  // The agent on screen per surface, as the view-carrying sites last saw it.
  const viewed = new Map<string, string>()
  // Set when the view changes, so the status line is drawn again at once
  // rather than at its next output.
  let isStale = false
  let lastDrawAt = 0
  let timer: Timer | undefined

  function noteView(surface: string, agentId: string | undefined): void {
    if (viewed.get(surface) === agentId) {
      return
    }
    if (agentId === undefined) {
      viewed.delete(surface)
    } else {
      viewed.set(surface, agentId)
    }
    isStale = true
  }

  // session.start comes again after /clear, /compact and a resume: replace
  // the timer rather than stack another. A hot reload stops it by itself.
  on('session.start', ($, e, next) => {
    timer?.cancel()
    timer = $.clock.every(TICK_MS, () => {
      const isDue = viewed.size > 0 && Date.now() - lastDrawAt >= AGENT_REDRAW_MS
      if (isStale || isDue) {
        isStale = false
        $.ui.invalidate('ui.render')
      }
    })

    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, ($, e, next) => {
    noteView(e.surface, e.props.view.agentId)

    return next(e)
  })

  on('ui.render', { component: 'Underlay' }, ($, e, next) => {
    noteView(e.surface, e.props.view.agentId)

    return next(e)
  })

  on('ui.render', { component: 'StatusLine' }, async ($, e, next) => {
    lastDrawAt = Date.now()
    const agentId = viewed.get(e.surface)
    const text = e.props.text
    if (agentId === undefined || text === null || e.props.isManaged) {
      return next(e)
    }

    const agent = (await $.agent.list()).find(one => one.id === agentId)
    if (agent === undefined) {
      return next(e)
    }

    return next({ ...e, props: { ...e.props, text: rewriteStatusLine(text, agent) } })
  })
}
