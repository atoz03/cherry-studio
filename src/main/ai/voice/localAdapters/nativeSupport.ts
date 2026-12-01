import { randomUUID } from 'node:crypto'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'

import { application } from '@application'
import type * as SystemSpeechContracts from '@cherrystudio/system-speech/contracts'
import type { SystemSpeechNativeClient } from '@cherrystudio/system-speech/native'
import { loggerService } from '@logger'
import { UtilityProcessError } from '@main/core/utilityProcess/UtilityProcessError'

import { VoiceRuntimeError } from '../VoiceRuntimeError'
import { voiceAudioProcess } from './voiceAudioProcess'

const logger = loggerService.withContext('NativeVoiceSupport')

export function checkAbort(signal?: AbortSignal): void {
  if (signal?.aborted) throw new VoiceRuntimeError('aborted')
}

/** Set by the first native request, so boot never loads the SDK or the zod build it pulls in. */
let contracts: typeof SystemSpeechContracts | undefined

/** An SDK error only exists once a request loaded the SDK, so this check loads nothing. */
export function isSystemSpeechError(error: unknown): error is SystemSpeechContracts.SystemSpeechError {
  return contracts !== undefined && error instanceof contracts.SystemSpeechError
}

export function nativeClient(timeoutMs?: number): Pick<SystemSpeechNativeClient, 'request'> {
  return {
    request: async (request, options) => {
      const [native, loaded] = await Promise.all([
        import('@cherrystudio/system-speech/native'),
        import('@cherrystudio/system-speech/contracts')
      ])
      contracts = loaded
      const helperPath = application.getPath('feature.voice.helper_file')
      return new native.SystemSpeechNativeClient({ helperPath, timeoutMs }).request(request, options)
    }
  }
}

export async function decodeVoiceRecording(audio: Uint8Array, callerSignal?: AbortSignal) {
  const timeout = AbortSignal.timeout(30_000)
  const signal = callerSignal ? AbortSignal.any([callerSignal, timeout]) : timeout
  return application
    .get('UtilityProcessManager')
    .client(voiceAudioProcess)
    .request('decode', { audio, mimeType: 'audio/webm;codecs=opus' }, { signal })
    .catch((error: unknown) => {
      if (timeout.aborted && !callerSignal?.aborted) throw new VoiceRuntimeError('timeout')
      throw error
    })
}

export function normalizeFailure(error: unknown, signal?: AbortSignal): VoiceRuntimeError {
  if (signal?.aborted) return new VoiceRuntimeError('aborted')
  if (error instanceof VoiceRuntimeError) return error
  if (
    error instanceof UtilityProcessError &&
    typeof error.remote?.code === 'string' &&
    ['VOICE_AUDIO_INVALID', 'VOICE_AUDIO_UNSUPPORTED', 'VOICE_AUDIO_LIMIT'].includes(error.remote?.code ?? '')
  )
    return new VoiceRuntimeError('invalid_audio')
  if (isSystemSpeechError(error)) {
    switch (error.code) {
      case 'cancelled':
        return new VoiceRuntimeError('aborted')
      case 'unsupported_locale':
      case 'unsupported_os':
        return new VoiceRuntimeError('unsupported')
      case 'asset_required':
        return new VoiceRuntimeError('asset_required')
      case 'voice_unavailable':
        return new VoiceRuntimeError('voice_unavailable')
      case 'timeout':
        return new VoiceRuntimeError('timeout')
      case 'invalid_request':
        return new VoiceRuntimeError('invalid_request')
    }
  }
  return new VoiceRuntimeError('operation_failed')
}

export async function withScratch<T>(
  operation: (directory: string) => Promise<T>,
  signal?: AbortSignal,
  mapFailure = normalizeFailure
): Promise<T> {
  checkAbort(signal)
  const directory = join(application.getPath('feature.voice.temp'), randomUUID())
  let result!: T
  let failure: VoiceRuntimeError | undefined
  try {
    await mkdir(directory, { mode: 0o700 })
    checkAbort(signal)
    result = await operation(directory)
  } catch (error) {
    failure = mapFailure(error, signal)
  }
  try {
    await rm(directory, { recursive: true, force: true })
  } catch {
    logger.warn('Voice scratch cleanup failed')
    failure ??= new VoiceRuntimeError('operation_failed')
  }
  if (failure) throw failure
  return result
}
