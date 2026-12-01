import { topicService } from '@data/services/TopicService'
import { assertTopicsSettled, TopicBusyError, withTopicLocks } from '@main/services/topicLocks'
import { IpcError } from '@shared/ipc/errors/IpcError'
import { topicErrorCodes } from '@shared/ipc/errors/topic'
import type { topicRequestSchemas } from '@shared/ipc/schemas/topic'
import type { IpcHandlersFor } from '@shared/ipc/types'

/** Merging rewrites every involved topic, so it runs only while none of them has a turn in flight. */
export const topicHandlers: IpcHandlersFor<typeof topicRequestSchemas> = {
  'topic.merge': async (input) => {
    const topicIds = [input.targetId, ...input.sourceIds]
    try {
      return await withTopicLocks(topicIds, () => {
        assertTopicsSettled(topicIds)
        return topicService.merge(input)
      })
    } catch (error) {
      if (error instanceof TopicBusyError) {
        throw new IpcError(topicErrorCodes.TOPIC_BUSY, error.message, { topicIds: error.topicIds })
      }
      throw error
    }
  }
}
