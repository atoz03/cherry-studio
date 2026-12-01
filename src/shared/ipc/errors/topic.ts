import { IpcError } from './IpcError'

export const topicErrorCodes = {
  TOPIC_BUSY: 'TOPIC_BUSY'
} as const

export function isTopicBusyError(error: unknown): error is IpcError {
  return error instanceof IpcError && error.code === topicErrorCodes.TOPIC_BUSY
}
