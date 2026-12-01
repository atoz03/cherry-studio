import * as z from 'zod'

import { MergeTopicsSchema, type MergeTopicsResult } from '@shared/data/api/schemas/topics'
import { TopicSchema } from '@shared/data/types/topic'

import { defineRoute } from '../define'

/** Topic commands that coordinate the AI runtime with persisted conversations. */
export const topicRequestSchemas = {
  'topic.merge': defineRoute({
    input: MergeTopicsSchema,
    output: z.strictObject({
      topic: TopicSchema,
      mergedIds: z.array(z.string())
    }) satisfies z.ZodType<MergeTopicsResult>
  })
}
