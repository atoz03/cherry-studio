import { MockUsePreferenceUtils } from '@test-mocks/renderer/usePreference'
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@renderer/hooks/useTheme', () => ({ useTheme: () => ({ theme: 'light' }) }))
vi.mock('@renderer/hooks/useModel', () => ({ useModelById: () => ({ model: undefined }) }))
vi.mock('@renderer/hooks/useProvider', () => ({ useProviders: () => ({ providers: [] }) }))
vi.mock('@renderer/components/DefaultModelSelector', () => ({ DefaultModelSelector: () => null }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

import { BuiltinPromptSettings } from '../BuiltinPromptSettings'

const PREFERENCE_BY_ROW = {
  citations: 'chat.prompt_settings.citations.enabled',
  current_date: 'chat.prompt_settings.current_date.enabled',
  mcp_instructions: 'chat.prompt_settings.mcp_instructions.enabled',
  fs_read: 'chat.prompt_settings.fs_read.enabled'
} as const

const switchFor = (row: keyof typeof PREFERENCE_BY_ROW) =>
  screen.getByRole('switch', { name: `settings.models.built_in_prompts.${row}` })

describe('BuiltinPromptSettings', () => {
  beforeEach(() => {
    MockUsePreferenceUtils.setMultiplePreferenceValues(
      Object.fromEntries(Object.values(PREFERENCE_BY_ROW).map((key) => [key, true]))
    )
  })

  afterEach(() => {
    MockUsePreferenceUtils.resetMocks()
  })

  it.each(Object.keys(PREFERENCE_BY_ROW) as (keyof typeof PREFERENCE_BY_ROW)[])(
    'turning off %s writes only its own preference',
    (row) => {
      render(<BuiltinPromptSettings />)

      fireEvent.click(switchFor(row))

      for (const [otherRow, key] of Object.entries(PREFERENCE_BY_ROW)) {
        expect(MockUsePreferenceUtils.getPreferenceValue(key), key).toBe(otherRow !== row)
      }
    }
  )

  it('shows each switch with its own stored value', () => {
    MockUsePreferenceUtils.setPreferenceValue(PREFERENCE_BY_ROW.current_date, false)

    render(<BuiltinPromptSettings />)

    expect(switchFor('current_date')).not.toBeChecked()
    expect(switchFor('citations')).toBeChecked()
    expect(switchFor('mcp_instructions')).toBeChecked()
    expect(switchFor('fs_read')).toBeChecked()
  })
})
