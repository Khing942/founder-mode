// The model behind every character and judge: DeepSeek V4.1 Flash on Luminal (the endpoint the
// Freebuff API routes Flash to) or through the Freebuff API, with DeepSeek's own API as a fallback. Each call asks for one
// function call so the reply is structured JSON. Calls are budgeted for the whole process
// (concurrency, per-minute rate, daily spend), time out, and never throw: a failed call returns
// null and the game falls back to its own rules.
//
// Keys come from the environment only, tried in this order: LUMINAL_API_KEY, FREEBUFF_API_KEY
// (a Freebuff API key), DEEPSEEK_API_KEY. With none, the game runs on its rule-based characters.

/**
 * Model text cut to at most `max` characters without breaking a word: at the last full sentence
 * when one ends near the limit, otherwise at the last word with an ellipsis.
 */
export function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim()
  if (t.length <= max) return t
  const cut = t.slice(0, max - 1)
  const space = cut.lastIndexOf(' ')
  const words = (space > max * 0.5 ? cut.slice(0, space) : cut).replace(/[\s,;:–—-]+$/, '')
  const stop = Math.max(words.lastIndexOf('. '), words.lastIndexOf('! '), words.lastIndexOf('? '), /[.!?]$/.test(words) ? words.length - 1 : -1)
  return stop > max * 0.6 ? words.slice(0, stop + 1) : `${words}…`
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface JsonSchema {
  type: 'object'
  properties: Record<string, unknown>
  required: string[]
}

/** What the page shows on a model-written reply. Null means the rule-based fallback answered. */
export type ModelName = string
export const FLASH = 'DeepSeek V4.1 Flash'

interface Lane {
  name: string
  /** The model's name as players see it. */
  label: ModelName
  url: string
  key: string
  model: string
  /** USD per million tokens: prompt read fresh, prompt read from the cache, written. */
  price: { miss: number; hit: number; out: number }
  /** Extra request fields this endpoint needs (the switch that turns thinking off). */
  extra?: Record<string, unknown>
}

const LUMINAL_URL = 'https://flash.luminal.cloud/v1/chat/completions'
const FREEBUFF_URL = 'https://freebuff.com/api/v1/paid/chat/completions'
const DEEPSEEK_URL = 'https://api.deepseek.com/chat/completions'
/** The most the whole server spends on the model in a UTC day. */
const DAILY_DOLLARS = 150
const MAX_CONCURRENT = 16
const PER_MINUTE = 600
const TIMEOUT_MS = 25_000
/**
 * Thinking off, in DeepSeek's own field (Luminal's vLLM reads the same one). Every answer here is
 * a short line or a few choices: thinking would add seconds and come out of max_tokens.
 */
const NO_THINKING = { thinking: { type: 'disabled' } }

function lanes(): Lane[] {
  const out: Lane[] = []
  const lu = process.env.LUMINAL_API_KEY?.trim()
  // Luminal's peak card (web/src/llm-api/luminal.ts).
  if (lu)
    out.push({
      name: 'luminal',
      label: FLASH,
      url: LUMINAL_URL,
      key: lu,
      model: 'deepseek-ai/DeepSeek-V4.1-Flash',
      price: { miss: 0.099, hit: 0.00135, out: 0.18 },
      extra: NO_THINKING,
    })
  // The Freebuff API's request schema is strict and has no thinking field (an unknown key is a
  // 400), so none is sent. It forwards to Luminal, which measured no thinking without one.
  const fb = process.env.FREEBUFF_API_KEY
  if (fb) out.push({ name: 'freebuff', label: FLASH, url: FREEBUFF_URL, key: fb, model: 'deepseek-v4.1-flash', price: { miss: 0.165, hit: 0.0033, out: 0.66 } })
  // DeepSeek's V4 models think by default, and thinking mode refuses the forced tool_choice.
  const ds = process.env.DEEPSEEK_API_KEY
  if (ds) out.push({ name: 'deepseek', label: 'DeepSeek Chat', url: DEEPSEEK_URL, key: ds, model: 'deepseek-chat', price: { miss: 0.27, hit: 0.07, out: 1.1 }, extra: NO_THINKING })
  return out
}

export interface AiStats {
  asked: number
  answered: number
  failed: number
  skipped: number
  dollars: number
  day: string
  lanes: string[]
}

const stats: AiStats = { asked: 0, answered: 0, failed: 0, skipped: 0, dollars: 0, day: '', lanes: [] }
let inFlight = 0
const recent: number[] = []

export const aiAvailable = () => lanes().length > 0
export const aiStats = (): AiStats => ({ ...stats, lanes: lanes().map((l) => l.name) })

function budgetOk(): boolean {
  const today = new Date().toISOString().slice(0, 10)
  if (stats.day !== today) {
    stats.day = today
    stats.dollars = 0
  }
  const now = Date.now()
  while (recent.length && recent[0]! < now - 60_000) recent.shift()
  return stats.dollars < DAILY_DOLLARS && inFlight < MAX_CONCURRENT && recent.length < PER_MINUTE
}

/**
 * Asks the model to call `fn` with arguments matching `schema`. Returns the parsed arguments,
 * or null when no model is configured, the budget is spent, or anything goes wrong.
 */
export async function callJson<T>(messages: ChatMessage[], fn: { name: string; description: string; schema: JsonSchema }, opts: { maxTokens?: number; temperature?: number } = {}): Promise<T | null> {
  return (await callModel<T>(messages, fn, opts)).data
}

/** callJson, plus which model wrote the answer (null when nothing did). */
export async function callModel<T>(messages: ChatMessage[], fn: { name: string; description: string; schema: JsonSchema }, opts: { maxTokens?: number; temperature?: number } = {}): Promise<{ data: T | null; model: ModelName | null }> {
  const ls = lanes()
  if (!ls.length) return { data: null, model: null }
  if (!budgetOk()) {
    stats.skipped++
    return { data: null, model: null }
  }
  stats.asked++
  recent.push(Date.now())
  inFlight++
  try {
    for (const lane of ls) {
      const out = await tryLane<T>(lane, messages, fn, opts)
      if (out) {
        stats.answered++
        return { data: out, model: lane.label }
      }
    }
    stats.failed++
    return { data: null, model: null }
  } finally {
    inFlight--
  }
}

async function tryLane<T>(lane: Lane, messages: ChatMessage[], fn: { name: string; description: string; schema: JsonSchema }, opts: { maxTokens?: number; temperature?: number }): Promise<T | null> {
  try {
    const res = await fetch(lane.url, {
      method: 'POST',
      headers: { authorization: `Bearer ${lane.key}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: lane.model,
        messages,
        max_tokens: opts.maxTokens ?? 700,
        temperature: opts.temperature ?? 0.9,
        tools: [{ type: 'function', function: { name: fn.name, description: fn.description, parameters: fn.schema } }],
        tool_choice: { type: 'function', function: { name: fn.name } },
        ...lane.extra,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!res.ok) {
      const body = await res.text().catch(() => '')
      console.warn(`[ai] ${lane.name} ${res.status} ${body.slice(0, 160)}`)
      return null
    }
    const data = (await res.json()) as {
      choices?: { message?: { content?: string | null; tool_calls?: { function?: { arguments?: string } }[] } }[]
      usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_cache_hit_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } }
    }
    const u = data.usage
    if (u) {
      const hit = u.prompt_cache_hit_tokens ?? u.prompt_tokens_details?.cached_tokens ?? 0
      const miss = Math.max(0, (u.prompt_tokens ?? 0) - hit)
      stats.dollars += (miss * lane.price.miss + hit * lane.price.hit + (u.completion_tokens ?? 0) * lane.price.out) / 1e6
    }
    const msg = data.choices?.[0]?.message
    const raw = msg?.tool_calls?.[0]?.function?.arguments ?? msg?.content ?? ''
    return parseJson<T>(raw)
  } catch (e) {
    console.warn(`[ai] ${lane.name} failed: ${(e as Error).message}`)
    return null
  }
}

/** The first JSON object in a string (models sometimes wrap it in prose or fences). */
export function parseJson<T>(raw: string): T | null {
  if (!raw) return null
  try {
    return JSON.parse(raw) as T
  } catch {
    const start = raw.indexOf('{')
    const end = raw.lastIndexOf('}')
    if (start < 0 || end <= start) return null
    try {
      return JSON.parse(raw.slice(start, end + 1)) as T
    } catch {
      return null
    }
  }
}
