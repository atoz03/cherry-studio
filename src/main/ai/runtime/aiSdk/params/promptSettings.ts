import { application } from '@application'
import type { EffectivePromptSettings, PromptSettingsOverride } from '@shared/data/types/promptSettings'

/**
 * Collapse the two prompt-settings layers (global `chat.prompt_settings.*` → assistant override)
 * per field. Only an explicit `false` turns a global off, so an unreadable preference keeps the
 * block on — the behavior from before these toggles existed.
 */
export function resolvePromptSettings(assistant?: PromptSettingsOverride | null): EffectivePromptSettings {
  const prefs = application.get('PreferenceService')
  return {
    citations: assistant?.citations ?? prefs.get('chat.prompt_settings.citations.enabled') !== false,
    currentDate: assistant?.currentDate ?? prefs.get('chat.prompt_settings.current_date.enabled') !== false,
    mcpInstructions: assistant?.mcpInstructions ?? prefs.get('chat.prompt_settings.mcp_instructions.enabled') !== false,
    fsRead: assistant?.fsRead ?? prefs.get('chat.prompt_settings.fs_read.enabled') !== false
  }
}
