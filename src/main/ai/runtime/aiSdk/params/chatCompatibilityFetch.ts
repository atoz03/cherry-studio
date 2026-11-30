const fetchCache = new WeakMap<typeof globalThis.fetch, typeof globalThis.fetch>()
const incompatibleParameter =
  /unsupported|unrecognized|unknown|unexpected|not supported|not permitted|not allowed|extra inputs/i

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function isTokenLimit(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

async function readParameterError(response: Response): Promise<{ param?: string; message: string } | undefined> {
  if (response.status !== 400 && response.status !== 422) return
  try {
    const payload = asRecord(await response.clone().json())
    const error = asRecord(payload?.error) ?? payload
    const param = typeof error?.param === 'string' ? error.param : undefined
    const message = typeof error?.message === 'string' ? error.message : undefined
    if (message) return { param, message }
  } catch {
    // 保留原始响应，交由 SDK 展示服务商的错误。
  }
  return undefined
}

export function createChatCompatibilityFetch(innerFetch: typeof globalThis.fetch): typeof globalThis.fetch {
  const cached = fetchCache.get(innerFetch)
  if (cached) return cached

  const wrapped: typeof globalThis.fetch = async (input, init) => {
    if (init?.method?.toUpperCase() !== 'POST' || typeof init.body !== 'string') return innerFetch(input, init)

    let body: Record<string, unknown> | undefined
    try {
      body = asRecord(JSON.parse(init.body))
    } catch {
      return innerFetch(input, init)
    }
    if (!body || !Array.isArray(body.messages)) return innerFetch(input, init)

    const streamOptions = asRecord(body.stream_options)
    let canRemoveUsage = body.stream === true && streamOptions?.include_usage === true
    let tokenField = isTokenLimit(body.max_completion_tokens) ? 'max_completion_tokens' : 'max_tokens'
    const budget = body[tokenField]
    let canRenameBudget = isTokenLimit(budget)
    if (!canRemoveUsage && !canRenameBudget) return innerFetch(input, init)

    let request = init
    if (tokenField === 'max_completion_tokens' && 'max_tokens' in body) {
      delete body.max_tokens
      request = { ...init, body: JSON.stringify(body) }
    }

    let response = await innerFetch(input, request)
    while ((canRemoveUsage || canRenameBudget) && !init.signal?.aborted) {
      const error = await readParameterError(response)
      if (!error || init.signal?.aborted) break
      const message = error.message.toLowerCase().replace(/['"`]/g, '')

      if (
        canRemoveUsage &&
        (error.param === 'stream_options' ||
          error.param === 'stream_options.include_usage' ||
          /\b(?:stream_options|include_usage)\b/.test(message)) &&
        incompatibleParameter.test(message)
      ) {
        canRemoveUsage = false
        const otherOptions = { ...streamOptions }
        delete otherOptions.include_usage
        if (Object.keys(otherOptions).length) body.stream_options = otherOptions
        else delete body.stream_options
      } else {
        const alternate = tokenField === 'max_tokens' ? 'max_completion_tokens' : 'max_tokens'
        const rejectedField = error.param === tokenField || new RegExp(`\\b${tokenField}\\b`).test(message)
        const requestsAlternate = new RegExp(`\\b(?:use|specify|only supports?) ${alternate}\\b`).test(message)
        if (!canRenameBudget || !rejectedField || (!requestsAlternate && !incompatibleParameter.test(message))) break

        canRenameBudget = false
        delete body[tokenField]
        body[alternate] = budget
        tokenField = alternate
      }

      // 参数校验失败发生在生成之前，才允许重发原请求。
      void response.body?.cancel().catch(() => {})
      response = await innerFetch(input, { ...init, body: JSON.stringify(body) })
    }
    return response
  }

  fetchCache.set(innerFetch, wrapped)
  return wrapped
}
