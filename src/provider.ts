// The model side, kept behind one small interface so any API can be plugged in.
// The secretary's behavior lives in its prompt and three tools, not in a provider — swapping the
// model must not change what the secretary does.

export type Role = 'system' | 'user' | 'assistant' | 'tool'

export interface ToolCall {
  id: string
  name: string
  /** JSON text as the model produced it — validate before use. */
  arguments: string
}

export interface Message {
  role: Role
  content: string | null
  toolCalls?: ToolCall[]
  toolCallId?: string
}

export interface ToolSpec {
  name: string
  description: string
  parameters: Record<string, unknown> // JSON Schema
}

export interface CompleteRequest {
  messages: Message[]
  /** Omit or pass [] to force a plain text answer. */
  tools?: ToolSpec[]
  /** Stable per session — lets providers with prefix caching group requests. */
  cacheKey?: string
}

export interface CompleteResult {
  text: string | null
  toolCalls: ToolCall[]
  usage?: { promptTokens?: number; cachedTokens?: number; completionTokens?: number }
}

export interface ModelProvider {
  readonly name: string
  complete(request: CompleteRequest): Promise<CompleteResult>
}
