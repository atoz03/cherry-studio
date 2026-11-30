import { mockMainLoggerService } from '@test-mocks/MainLoggerService'
import { expect, it } from 'vitest'

import { MiddlewareEngine } from '../MiddlewareEngine'

it('redacts provider credentials in request logs without changing the request', async () => {
  const body = { name: 'relay', settings: { apiKey: 'private-api-key' } }
  await new MiddlewareEngine().executeMiddlewares({
    request: { id: 'request', method: 'POST', path: '/providers', body },
    response: { id: 'request', status: 200 },
    data: new Map()
  })

  expect(mockMainLoggerService.debug).toHaveBeenCalledWith(
    'Incoming request: POST /providers',
    expect.objectContaining({ body: { name: 'relay', settings: { apiKey: '<redacted>' } } })
  )
  expect(body.settings.apiKey).toBe('private-api-key')
})
