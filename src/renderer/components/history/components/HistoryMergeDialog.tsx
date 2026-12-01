import { ArrowDown, ArrowUp } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button, ConfirmDialog, DescriptionSwitch, SegmentedControl, SelectDropdown } from '@cherrystudio/ui'
import type { MergeTopicsDto } from '@shared/data/api/schemas/topics'

export interface HistoryMergeCandidate {
  id: string
  label: string
}

interface HistoryMergeDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The selected records, in display order. */
  candidates: readonly HistoryMergeCandidate[]
  /** Resolves false to keep the dialog open after a failed merge. */
  onMerge: (request: MergeTopicsDto) => Promise<boolean>
}

/** Picks the conversation to keep, the order of the merged turns, and whether each part keeps its own context. */
export function HistoryMergeDialog({ open, onOpenChange, candidates, onMerge }: HistoryMergeDialogProps) {
  const { t } = useTranslation()
  const [targetId, setTargetId] = useState(() => candidates[0]?.id ?? '')
  const [order, setOrder] = useState<MergeTopicsDto['order']>('chronological')
  const [divider, setDivider] = useState(true)
  const [manualOrder, setManualOrder] = useState<readonly string[]>(() => candidates.map(({ id }) => id))
  const [merging, setMerging] = useState(false)

  // The selection can shrink while the dialog is open; fall back to what is still selected.
  const candidateById = new Map(candidates.map((candidate) => [candidate.id, candidate]))
  const effectiveTargetId = candidateById.has(targetId) ? targetId : (candidates[0]?.id ?? '')
  const sourceIds = [
    ...manualOrder.filter((id) => candidateById.has(id)),
    ...candidates.map(({ id }) => id).filter((id) => !manualOrder.includes(id))
  ].filter((id) => id !== effectiveTargetId)

  const moveSource = (index: number, offset: -1 | 1) => {
    const next = [...sourceIds]
    ;[next[index], next[index + offset]] = [next[index + offset], next[index]]
    setManualOrder(next)
  }

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('history.records.mergeTopics.title')}
      description={t('history.records.mergeTopics.description', { count: candidates.length })}
      content={
        <div className="space-y-4">
          <div className="space-y-2">
            <div className="text-muted-foreground text-xs leading-4 font-medium">
              {t('history.records.mergeTopics.target')}
            </div>
            <SelectDropdown
              items={[...candidates]}
              selectedId={effectiveTargetId}
              onSelect={setTargetId}
              placeholder={t('history.records.mergeTopics.target')}
              triggerClassName="h-8 rounded-md border-border-subtle bg-card text-xs shadow-none"
              renderSelected={(candidate) => <span className="truncate">{candidate.label}</span>}
              renderItem={(candidate) => <span className="truncate">{candidate.label}</span>}
            />
          </div>
          <div className="space-y-2">
            <div className="text-muted-foreground text-xs leading-4 font-medium">
              {t('history.records.mergeTopics.order.label')}
            </div>
            <SegmentedControl<MergeTopicsDto['order']>
              size="sm"
              value={order}
              onValueChange={setOrder}
              options={[
                { value: 'chronological', label: t('history.records.mergeTopics.order.chronological') },
                { value: 'manual', label: t('history.records.mergeTopics.order.manual') }
              ]}
            />
            {order === 'manual' && (
              <ol className="space-y-1 text-xs" aria-label={t('history.records.mergeTopics.order.label')}>
                {[effectiveTargetId, ...sourceIds].map((id, index) => (
                  <li key={id} className="flex min-h-7 items-center gap-2">
                    <span className="text-muted-foreground w-4 shrink-0 tabular-nums">{index + 1}</span>
                    <span className="min-w-0 flex-1 truncate">{candidateById.get(id)?.label}</span>
                    {index > 0 && (
                      <>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={t('history.records.mergeTopics.order.move_up')}
                          disabled={index === 1}
                          onClick={() => moveSource(index - 1, -1)}>
                          <ArrowUp className="size-3.5" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={t('history.records.mergeTopics.order.move_down')}
                          disabled={index === sourceIds.length}
                          onClick={() => moveSource(index - 1, 1)}>
                          <ArrowDown className="size-3.5" />
                        </Button>
                      </>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </div>
          <DescriptionSwitch
            label={t('history.records.mergeTopics.divider.label')}
            description={t('history.records.mergeTopics.divider.description')}
            checked={divider}
            onCheckedChange={setDivider}
          />
        </div>
      }
      confirmText={t('history.records.mergeTopics.confirm')}
      cancelText={t('common.cancel')}
      confirmLoading={merging}
      confirmDisabled={merging || sourceIds.length === 0}
      cancelDisabled={merging}
      onConfirm={async () => {
        setMerging(true)
        try {
          return await onMerge({ targetId: effectiveTargetId, sourceIds, order, divider })
        } finally {
          setMerging(false)
        }
      }}
    />
  )
}
