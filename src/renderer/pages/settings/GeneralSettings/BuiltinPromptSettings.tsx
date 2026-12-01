import { Fragment } from 'react'
import { useTranslation } from 'react-i18next'

import { Switch } from '@cherrystudio/ui'
import { usePreference } from '@data/hooks/usePreference'
import {
  SettingDescription,
  SettingDivider,
  SettingGroup,
  SettingRow,
  SettingTitle
} from '@renderer/components/SettingsPrimitives'
import { useTheme } from '@renderer/hooks/useTheme'

import { SettingRowTitleWithTooltip } from './ContextManagementSettings'

/**
 * Global layer of the `chat.prompt_settings.*` toggles (the assistant edit
 * dialog's built-in prompts override seeds from — and wins over — these).
 */
export const BuiltinPromptSettings = () => {
  const { t } = useTranslation()
  const { theme } = useTheme()
  const [citations, setCitations] = usePreference('chat.prompt_settings.citations.enabled')
  const [currentDate, setCurrentDate] = usePreference('chat.prompt_settings.current_date.enabled')
  const [mcpInstructions, setMcpInstructions] = usePreference('chat.prompt_settings.mcp_instructions.enabled')
  const [fsRead, setFsRead] = usePreference('chat.prompt_settings.fs_read.enabled')
  const rows = [
    {
      id: 'setting-general-prompt-citations',
      titleKey: 'settings.models.built_in_prompts.citations',
      descriptionKey: 'settings.models.built_in_prompts.citations_description',
      checked: citations,
      onChange: setCitations
    },
    {
      id: 'setting-general-prompt-current-date',
      titleKey: 'settings.models.built_in_prompts.current_date',
      descriptionKey: 'settings.models.built_in_prompts.current_date_description',
      checked: currentDate,
      onChange: setCurrentDate
    },
    {
      id: 'setting-general-prompt-mcp-instructions',
      titleKey: 'settings.models.built_in_prompts.mcp_instructions',
      descriptionKey: 'settings.models.built_in_prompts.mcp_instructions_description',
      checked: mcpInstructions,
      onChange: setMcpInstructions
    },
    {
      id: 'setting-general-prompt-fs-read',
      titleKey: 'settings.models.built_in_prompts.fs_read',
      descriptionKey: 'settings.models.built_in_prompts.fs_read_description',
      checked: fsRead,
      onChange: setFsRead
    }
  ]

  return (
    <SettingGroup theme={theme}>
      <SettingTitle>{t('settings.models.built_in_prompts.title')}</SettingTitle>
      <SettingDescription>{t('settings.models.built_in_prompts.description')}</SettingDescription>
      {rows.map((row) => (
        <Fragment key={row.id}>
          <SettingDivider />
          <SettingRow id={row.id} className="scroll-mt-6">
            <div className="min-w-0 flex-1">
              <SettingRowTitleWithTooltip title={t(row.titleKey)} description={t(row.descriptionKey)} />
            </div>
            <Switch
              checked={row.checked}
              onCheckedChange={(checked) => void row.onChange(checked)}
              aria-label={t(row.titleKey)}
            />
          </SettingRow>
        </Fragment>
      ))}
    </SettingGroup>
  )
}
