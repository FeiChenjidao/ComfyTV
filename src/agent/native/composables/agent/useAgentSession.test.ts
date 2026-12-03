import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { toTurnId } from '../../schemas/agentApiSchema'
import { useAgentConversationStore } from '../../stores/agent/agentConversationStore'
import type { AgentRestClient } from '../../services/agent/agentRestClient'
import { useAgentSession, type AgentEventSource } from './useAgentSession'

function makeEventSource() {
  const listeners = new Set<(raw: unknown) => void>()
  const statuses = new Set<(live: boolean) => void>()
  const events: AgentEventSource = {
    subscribe(listener) {
      // The real event source creates a new wrapper for each subscription.
      const wrapper = (raw: unknown) => listener(raw)
      listeners.add(wrapper)
      return () => listeners.delete(wrapper)
    },
    onStatus(listener) {
      statuses.add(listener)
      return () => statuses.delete(listener)
    },
  }
  return {
    events,
    listeners,
    statuses,
    emit(raw: unknown) { for (const listener of listeners) listener(raw) },
    connection(live: boolean) { for (const listener of statuses) listener(live) },
  }
}

const sessions: Array<ReturnType<typeof useAgentSession>> = []

beforeEach(() => {
  setActivePinia(createPinia())
  localStorage.clear()
})
afterEach(() => {
  for (const session of sessions.splice(0)) session.stop()
})

function setup() {
  const source = makeEventSource()
  const rest = { getMessages: vi.fn(async () => ({ messages: [] })) } as unknown as AgentRestClient
  const session = useAgentSession({ events: source.events, rest })
  sessions.push(session)
  return { source, session, rest }
}

function textOf(store: ReturnType<typeof useAgentConversationStore>) {
  return store.messages.flatMap(message => message.parts)
    .filter(part => part.type === 'text').map(part => part.text).join('')
}
const delta = (text: string) => ({
  type: 'agent_message_delta',
  data: { thread_id: 'chat', message_id: 'reply', delta: text },
})

describe('agent session event ownership', () => {
  it('does not subscribe twice when start is called again', () => {
    const { source, session } = setup()
    session.start()
    session.start()
    const store = useAgentConversationStore()
    store.startTurn(toTurnId('reply'))
    source.emit(delta('只显示一次'))
    expect(source.listeners.size).toBe(1)
    expect(source.statuses.size).toBe(1)
    expect(textOf(store)).toBe('只显示一次')
  })

  it('only lets the newest mounted session append to the shared transcript', () => {
    const { source, session, rest } = setup()
    session.start()
    const newer = useAgentSession({ events: source.events, rest })
    sessions.push(newer)
    newer.start()
    const store = useAgentConversationStore()
    store.startTurn(toTurnId('reply'))
    source.emit(delta('正文'))
    source.emit(delta('正文'))
    expect(textOf(store)).toBe('正文正文')
    session.stop()
    source.emit(delta('结束'))
    expect(textOf(store)).toBe('正文正文结束')
  })

  it('ignores connection changes from a superseded session', () => {
    const old = setup()
    old.session.start()
    old.source.connection(true)
    const newer = setup()
    newer.session.start()
    const store = useAgentConversationStore()
    store.startTurn(toTurnId('reply'))
    old.source.connection(false)
    newer.source.emit(delta('仍在接收'))
    expect(store.activeTurnId).toBe('reply')
    expect(textOf(store)).toBe('仍在接收')
  })
})
