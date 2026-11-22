// Default provider: OpenAI Chat Completions with function tools.
// Request/response shape checked against developers.openai.com API reference (2026-11-22).
// Also works with any OpenAI-compatible server (OpenRouter, a local Ollama/LM Studio, …) by
// pointing SV_OPENAI_BASE_URL at it — that is the "many APIs" path for text models.
//
// The model name is NOT defaulted here on purpose: names change, and a guessed one fails late.

import type { CompleteRequest, CompleteResult, Message, ModelProvider } from '../provider.ts'

const OPENAI_BASE_URL = 'https://api.openai.com/v1'
const REQUEST_TIMEOUT_MS = 60_000

export interface OpenAIOptions {
  apiKey: string
  model: string
  baseUrl?: string
}

export function openAIFromEnv(env = process.env): OpenAIProvider {
  const apiKey = env.OPENAI_API_KEY
  const model = env.SV_MODEL
  if (!apiKey) throw new Error('OPENAI_API_KEY is not set')
  if (!model) throw new Error('SV_MODEL is not set (e.g. the chat model you want the secretary to use)')
  return new OpenAIProvider({ apiKey, model, baseUrl: env.SV_OPENAI_BASE_URL })
}

function toWire(message: Message) {
  if (message.role === 'tool') return { role: 'tool', content: message.content ?? '', tool_call_id: message.toolCallId }
  if (message.role === 'assistant' && message.toolCalls?.length) {
    return {
      role: 'assistant',
      content: message.content,
      tool_calls: message.toolCalls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.arguments } })),
    }
  }
  return { role: message.role, content: message.content ?? '' }
}

export class OpenAIProvider implements ModelProvider {
  readonly name: string
  private options: OpenAIOptions

  constructor(options: OpenAIOptions) {
    this.options = options
    this.name = `openai:${options.model}`
  }

  async complete(request: CompleteRequest): Promise<CompleteResult> {
    const baseUrl = this.options.baseUrl ?? OPENAI_BASE_URL
    const body: Record<string, unknown> = {
      model: this.options.model,
      messages: request.messages.map(toWire),
    }
    if (request.tools?.length) {
      body.tools = request.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }))
      body.tool_choice = 'auto'
    }
    // OpenAI caches a stable prompt prefix by itself; the key only groups a session's requests.
    // Other OpenAI-compatible servers may not know the field, so send it only to OpenAI.
    if (request.cacheKey && baseUrl === OPENAI_BASE_URL) body.prompt_cache_key = request.cacheKey

    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.options.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(`model request failed: ${res.status} ${data?.error?.message ?? ''}`.trim())

    const message = data.choices?.[0]?.message ?? {}
    return {
      text: message.content ?? null,
      toolCalls: (message.tool_calls ?? [])
        .filter((c: any) => c.type === 'function')
        .map((c: any) => ({ id: c.id, name: c.function.name, arguments: c.function.arguments ?? '{}' })),
      usage: {
        promptTokens: data.usage?.prompt_tokens,
        cachedTokens: data.usage?.prompt_tokens_details?.cached_tokens,
        completionTokens: data.usage?.completion_tokens,
      },
    }
  }
}
