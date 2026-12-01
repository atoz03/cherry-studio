import { application } from '@application'

export class TopicBusyError extends Error {
  readonly topicIds: string[]

  constructor(topicIds: string[]) {
    super(`Topics have unsettled work: ${topicIds.join(', ')}`)
    this.name = 'TopicBusyError'
    this.topicIds = topicIds
  }
}

/**
 * Runs `operation` while holding the AI dispatch lock of every topic, so no new
 * turn can start on them until it settles. Locks are taken in sorted id order,
 * which keeps concurrent multi-topic callers from deadlocking.
 */
export function withTopicLocks<T>(topicIds: readonly string[], operation: () => T | Promise<T>): Promise<T> {
  const streamManager = application.get('AiStreamManager')
  const ids = [...new Set(topicIds)].sort()
  const acquire = (index: number): Promise<T> => {
    const topicId = ids[index]
    if (!topicId) return Promise.resolve(operation())
    return streamManager.withDispatchLock(topicId, () => acquire(index + 1))
  }
  return acquire(0)
}

/** Throws {@link TopicBusyError} when any topic still has a stream or terminal write in flight. */
export function assertTopicsSettled(topicIds: readonly string[]): void {
  const streamManager = application.get('AiStreamManager')
  const busyTopicIds = topicIds.filter((topicId) => streamManager.hasUnsettledTopicWork(topicId))
  if (busyTopicIds.length > 0) throw new TopicBusyError(busyTopicIds)
}
