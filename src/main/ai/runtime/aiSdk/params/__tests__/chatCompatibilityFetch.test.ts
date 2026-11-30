import { expect, it, vi } from 'vitest'

import { createChatCompatibilityFetch } from '../chatCompatibilityFetch'

const url = 'https://relay.example/v1/chat/completions'
const messages = [{ role: 'user', content: 'Hi' }]
const errorResponse = (param: string, message: string) => Response.json({ error: { param, message } }, { status: 400 })

it('recovers from two distinct parameter rejections while preserving the conversation and budget', async () => {
  const innerFetch = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(errorResponse('stream_options', 'Unrecognized request argument: stream_options'))
    .mockResolvedValueOnce(
      errorResponse('max_tokens', 'Unsupported parameter: max_tokens. Use max_completion_tokens instead.')
    )
    .mockResolvedValueOnce(new Response('answer'))
  const fetchChat = createChatCompatibilityFetch(innerFetch)

  const response = await fetchChat(url, {
    method: 'POST',
    body: JSON.stringify({ messages, stream: true, stream_options: { include_usage: true }, max_tokens: 512 })
  })

  expect(await response.text()).toBe('answer')
  expect(innerFetch.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))).toEqual([
    { messages, stream: true, stream_options: { include_usage: true }, max_tokens: 512 },
    { messages, stream: true, max_tokens: 512 },
    { messages, stream: true, max_completion_tokens: 512 }
  ])
})

it('sends only the explicit completion budget when the SDK and custom parameters specify both keys', async () => {
  const innerFetch = vi.fn<typeof fetch>().mockResolvedValue(new Response('answer'))
  const fetchChat = createChatCompatibilityFetch(innerFetch)

  await fetchChat(url, {
    method: 'POST',
    body: JSON.stringify({ messages, max_tokens: 32, max_completion_tokens: 64 })
  })

  const sent = JSON.parse(String(innerFetch.mock.calls[0][1]?.body))
  expect(sent).toEqual({ messages, max_completion_tokens: 64 })
})

it('keeps unrelated provider errors readable and does not retry them', async () => {
  const failure = errorResponse('max_tokens', 'max_tokens must be less than 100')
  const innerFetch = vi.fn<typeof fetch>().mockResolvedValue(failure)
  const fetchChat = createChatCompatibilityFetch(innerFetch)

  const response = await fetchChat(url, { method: 'POST', body: JSON.stringify({ messages, max_tokens: 512 }) })

  expect(response.status).toBe(400)
  expect(await response.json()).toEqual({ error: { param: 'max_tokens', message: 'max_tokens must be less than 100' } })
  expect(innerFetch).toHaveBeenCalledTimes(1)
})

it('does not resend when the user has cancelled', async () => {
  const controller = new AbortController()
  const innerFetch = vi.fn<typeof fetch>(async () => {
    controller.abort()
    return errorResponse('max_tokens', 'Unsupported parameter: max_tokens. Use max_completion_tokens instead.')
  })

  await createChatCompatibilityFetch(innerFetch)(url, {
    method: 'POST',
    signal: controller.signal,
    body: JSON.stringify({ messages, max_tokens: 512 })
  })

  expect(innerFetch).toHaveBeenCalledTimes(1)
})
