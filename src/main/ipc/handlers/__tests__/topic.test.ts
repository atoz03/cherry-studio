import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { MergeTopicsDto } from '@shared/data/api/schemas/topics'
import { topicErrorCodes } from '@shared/ipc/errors/topic'

const { appGetMock, mergeMock } = vi.hoisted(() => ({ appGetMock: vi.fn(), mergeMock: vi.fn() }))
vi.mock('@application', () => ({ application: { get: appGetMock } }))
vi.mock('@data/services/TopicService', () => ({ topicService: { merge: mergeMock } }))

import { topicHandlers } from '../topic'

const busyTopicIds = new Set<string>()
const heldLocks: string[] = []
const streamManager = {
  withDispatchLock: async <T>(topicId: string, operation: () => Promise<T>) => {
    heldLocks.push(topicId)
    try {
      return await operation()
    } finally {
      heldLocks.splice(heldLocks.indexOf(topicId), 1)
    }
  },
  hasUnsettledTopicWork: (topicId: string) => busyTopicIds.has(topicId)
}

const ctx = { senderId: 'w1' }
const input: MergeTopicsDto = {
  targetId: 'topic-a',
  sourceIds: ['topic-c', 'topic-b'],
  order: 'chronological',
  divider: true
}

beforeEach(() => {
  vi.clearAllMocks()
  busyTopicIds.clear()
  appGetMock.mockImplementation((name: string) => {
    if (name === 'AiStreamManager') return streamManager
    throw new Error(`Unexpected application.get(${name})`)
  })
})

describe('topicHandlers', () => {
  it('merges while holding the dispatch lock of every involved topic', async () => {
    mergeMock.mockImplementation(() => {
      expect([...heldLocks].sort()).toEqual(['topic-a', 'topic-b', 'topic-c'])
      return { topic: { id: 'topic-a' }, mergedIds: ['topic-c', 'topic-b'] }
    })

    await expect(topicHandlers['topic.merge'](input, ctx)).resolves.toMatchObject({
      mergedIds: ['topic-c', 'topic-b']
    })
    expect(mergeMock).toHaveBeenCalledOnce()
  })

  it('refuses to merge while any involved topic is still generating', async () => {
    busyTopicIds.add('topic-b')

    await expect(topicHandlers['topic.merge'](input, ctx)).rejects.toMatchObject({
      code: topicErrorCodes.TOPIC_BUSY,
      data: { topicIds: ['topic-b'] }
    })
    expect(mergeMock).not.toHaveBeenCalled()
  })
})
