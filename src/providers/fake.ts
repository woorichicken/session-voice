// Scripted provider for tests and the live check: returns prepared answers in order and records
// every request, so a test can see exactly what would have left this Mac.

import type { CompleteRequest, CompleteResult, ModelProvider } from '../provider.ts'

export type Script = CompleteResult | ((request: CompleteRequest) => CompleteResult)

export class FakeProvider implements ModelProvider {
  readonly name = 'fake'
  readonly requests: CompleteRequest[] = []
  private script: Script[]

  constructor(script: Script[]) {
    this.script = [...script]
  }

  async complete(request: CompleteRequest): Promise<CompleteResult> {
    // Deep copy: the caller keeps mutating its message list.
    this.requests.push(JSON.parse(JSON.stringify(request)))
    const next = this.script.shift()
    if (!next) return { text: '(fake: script ended)', toolCalls: [] }
    return typeof next === 'function' ? next(request) : next
  }
}

let callCounter = 0
export const toolCall = (name: string, args: Record<string, unknown> = {}): CompleteResult => ({
  text: null,
  toolCalls: [{ id: `call_${++callCounter}`, name, arguments: JSON.stringify(args) }],
})

export const say = (text: string): CompleteResult => ({ text, toolCalls: [] })
