import { Check, ScanSearch } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Badge, Button } from '@cherrystudio/ui'
import {
  TOPIC_CLEANUP_REASONS,
  type TopicCleanupCandidate,
  type TopicCleanupReason
} from '@shared/data/api/schemas/topics'

const REASON_LABEL_KEYS = {
  empty: 'history.records.cleanup.reason.empty',
  no_reply: 'history.records.cleanup.reason.no_reply',
  error_only: 'history.records.cleanup.reason.error_only',
  trivial: 'history.records.cleanup.reason.trivial',
  duplicate_title: 'history.records.cleanup.reason.duplicate_title',
  duplicate_prompt: 'history.records.cleanup.reason.duplicate_prompt',
  stale: 'history.records.cleanup.reason.stale'
} as const satisfies Record<TopicCleanupReason, string>

export function TopicCleanupToggle({ active, onToggle }: { active: boolean; onToggle: () => void }) {
  const { t } = useTranslation()
  return (
    <Button
      type="button"
      variant={active ? 'secondary' : 'outline'}
      aria-pressed={active}
      className="h-8 gap-1.5 rounded-md px-2.5 text-xs shadow-none"
      onClick={onToggle}>
      <ScanSearch className="size-3.5" />
      <span>{t('history.records.cleanup.toggle')}</span>
    </Button>
  )
}

interface TopicCleanupBarProps {
  candidates: readonly TopicCleanupCandidate[]
  selectedReasons: readonly TopicCleanupReason[]
  onSelectedReasonsChange: (reasons: TopicCleanupReason[]) => void
}

/** Explains the review and filters it by reason; no selected reason lists every candidate. */
export function TopicCleanupBar({ candidates, selectedReasons, onSelectedReasonsChange }: TopicCleanupBarProps) {
  const { t } = useTranslation()
  const counts = new Map<TopicCleanupReason, number>()
  for (const { reasons } of candidates) {
    for (const reason of reasons) counts.set(reason, (counts.get(reason) ?? 0) + 1)
  }

  return (
    <div className="flex flex-wrap items-center gap-2 px-3 pb-2">
      <span className="text-muted-foreground text-xs">
        {t('history.records.cleanup.hint', { count: candidates.length })}
      </span>
      {TOPIC_CLEANUP_REASONS.filter((reason) => counts.has(reason)).map((reason) => {
        const selected = selectedReasons.includes(reason)
        return (
          <Button
            key={reason}
            type="button"
            size="sm"
            variant={selected ? 'secondary' : 'outline'}
            aria-pressed={selected}
            className="h-6 min-h-6 gap-1 rounded-full px-2 text-xs shadow-none"
            onClick={() =>
              onSelectedReasonsChange(
                selected ? selectedReasons.filter((item) => item !== reason) : [...selectedReasons, reason]
              )
            }>
            {selected && <Check className="size-3" />}
            {t(REASON_LABEL_KEYS[reason])}
            <span className="text-muted-foreground tabular-nums">{counts.get(reason)}</span>
          </Button>
        )
      })}
    </div>
  )
}

/** Why a listed conversation looks unused, shown after its title. */
export function TopicCleanupReasonBadges({ reasons }: { reasons: readonly TopicCleanupReason[] }) {
  const { t } = useTranslation()
  return (
    <span className="flex shrink-0 items-center gap-1">
      {reasons.map((reason) => (
        <Badge key={reason} variant="outline" className="text-muted-foreground px-1.5 py-0 font-normal">
          {t(REASON_LABEL_KEYS[reason])}
        </Badge>
      ))}
    </span>
  )
}
