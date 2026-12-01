import { Archive, FileJson, FolderInput, Merge, Trash2, X } from 'lucide-react'
import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  Button,
  ConfirmDialog,
  SearchInput,
  Select,
  SelectContent,
  SelectDropdown,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@cherrystudio/ui'
import { cn } from '@renderer/utils/style'
import type { MergeTopicsDto } from '@shared/data/api/schemas/topics'

import { ALL_SOURCE_ID } from '../historyRecordsHelpers'
import type {
  HistoryBulkMoveTarget,
  HistoryRecordsMode,
  HistorySourceStatus,
  HistoryStatusOption
} from '../historyRecordsTypes'
import { type HistoryMergeCandidate, HistoryMergeDialog } from './HistoryMergeDialog'

interface HistoryTopBarProps {
  mode: HistoryRecordsMode
  /** Left navbar slot (the shared sidebar toggle). */
  toolbarLeading?: ReactNode
  searchText: string
  searchPlaceholder: string
  onSearchTextChange: (value: string) => void
  selectedSourceId: string
  onSourceSelect: (sourceId: string) => void
  renderSourceFilter: (selectedId: string | null, onSelect: (id: string | null) => void) => ReactNode
  statusOptions?: HistoryStatusOption[]
  statusLabel?: string
  statusPlaceholder?: string
  selectedStatus?: HistorySourceStatus
  onStatusSelect?: (status: HistorySourceStatus) => void
  /** Mode-specific controls placed after the filters. */
  toolbarExtra?: ReactNode
  selectedCount: number
  bulkDeleteCount: number
  bulkMoveTargets?: readonly HistoryBulkMoveTarget[]
  onBulkDelete?: () => void | Promise<void>
  onBulkMove?: (targetId: string) => void | Promise<void>
  onBulkExport?: () => Promise<void>
  onBulkDeletePermanently?: () => Promise<void>
  /** Selected records offered as merge targets, in display order. */
  mergeCandidates?: readonly HistoryMergeCandidate[]
  onBulkMerge?: (request: MergeTopicsDto) => Promise<boolean>
}

const HistoryTopBar = ({
  mode,
  toolbarLeading,
  searchText,
  searchPlaceholder,
  onSearchTextChange,
  selectedSourceId,
  onSourceSelect,
  renderSourceFilter,
  statusOptions,
  statusLabel,
  statusPlaceholder,
  selectedStatus,
  onStatusSelect,
  toolbarExtra,
  selectedCount,
  bulkDeleteCount,
  bulkMoveTargets = [],
  onBulkDelete,
  onBulkMove,
  onBulkExport,
  onBulkDeletePermanently,
  mergeCandidates = [],
  onBulkMerge
}: HistoryTopBarProps) => {
  const { t } = useTranslation()
  const [moveDialogOpen, setMoveDialogOpen] = useState(false)
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [mergeDialogOpen, setMergeDialogOpen] = useState(false)
  // Remounts the merge dialog so every opening starts from the current selection.
  const [mergeDialogKey, setMergeDialogKey] = useState(0)
  const [exporting, setExporting] = useState(false)
  const [moveTargetId, setMoveTargetId] = useState('')
  const moveTargets = useMemo(() => Array.from(bulkMoveTargets), [bulkMoveTargets])
  const selectedMoveTarget = useMemo(
    () => moveTargets.find((target) => target.id === moveTargetId),
    [moveTargetId, moveTargets]
  )
  const canBulkDelete = bulkDeleteCount > 0 && !!onBulkDelete
  const canBulkMove = mode === 'assistant' && selectedCount > 0 && moveTargets.length > 0 && !!onBulkMove

  useEffect(() => {
    if (!moveDialogOpen) return
    if (moveTargets.length === 0) {
      setMoveTargetId('')
      return
    }
    if (!moveTargets.some((target) => target.id === moveTargetId)) {
      setMoveTargetId(moveTargets[0].id)
    }
  }, [moveDialogOpen, moveTargetId, moveTargets])

  return (
    <>
      <div className="flex h-11 shrink-0 items-center gap-2 bg-card px-2">
        {toolbarLeading ? <div className="flex shrink-0 items-center">{toolbarLeading}</div> : null}

        <div className="w-[220px] max-w-[38vw] [&_[data-slot=input-group-control]]:h-8 [&_[data-slot=input-group]]:h-8">
          <SearchInput
            value={searchText}
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
            onChange={(event) => onSearchTextChange(event.target.value)}
            onClear={() => onSearchTextChange('')}
            clearLabel={t('history.records.clearSearch')}
          />
        </div>

        {renderSourceFilter(selectedSourceId === ALL_SOURCE_ID ? null : selectedSourceId, (id) =>
          onSourceSelect(id ?? ALL_SOURCE_ID)
        )}
        {statusOptions && selectedStatus && onStatusSelect && (
          <div className="group/status-select relative flex items-center">
            <Select
              value={selectedStatus === ALL_SOURCE_ID ? '' : selectedStatus}
              onValueChange={(value) => onStatusSelect(value as HistorySourceStatus)}>
              <SelectTrigger
                aria-label={statusLabel}
                className={cn(
                  'h-8 w-[132px] text-xs',
                  selectedStatus !== ALL_SOURCE_ID &&
                    '[&_svg]:transition-opacity group-focus-within/status-select:[&_svg]:opacity-0 group-hover/status-select:[&_svg]:opacity-0 no-hover:[&_svg]:opacity-0'
                )}>
                <SelectValue placeholder={statusPlaceholder ?? statusLabel} />
              </SelectTrigger>
              <SelectContent>
                {statusOptions
                  .filter((option) => option.id !== ALL_SOURCE_ID)
                  .map((option) => (
                    <SelectItem key={option.id} value={option.id} className="text-xs">
                      <span className="flex items-center gap-2">
                        {option.dotClassName && (
                          <span className={cn('size-2 rounded-full bg-current', option.dotClassName)} />
                        )}
                        {option.label}
                      </span>
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
            {selectedStatus !== ALL_SOURCE_ID ? (
              <Button
                type="button"
                variant="ghost"
                aria-label={t('common.clear')}
                onClick={(event) => {
                  event.stopPropagation()
                  onStatusSelect(ALL_SOURCE_ID)
                }}
                className="text-muted-foreground pointer-events-none absolute top-1/2 right-2 flex size-5 min-h-0 shrink-0 -translate-y-1/2 items-center justify-center rounded-full bg-transparent p-0 opacity-0 shadow-none transition-[background-color,color,opacity] group-focus-within/status-select:pointer-events-auto group-focus-within/status-select:opacity-100 group-hover/status-select:pointer-events-auto group-hover/status-select:opacity-100 hover:bg-muted hover:text-foreground focus-visible:pointer-events-auto focus-visible:opacity-100 no-hover:pointer-events-auto no-hover:opacity-100">
                <X size={12} />
              </Button>
            ) : null}
          </div>
        )}
        {toolbarExtra}

        <div className="min-w-0 flex-1" />

        {mode === 'assistant' && (
          <Button
            type="button"
            variant="outline"
            className="h-8 gap-1.5 rounded-md px-2.5 text-xs shadow-none"
            disabled={!canBulkMove}
            onClick={() => {
              setMoveTargetId((current) => current || moveTargets[0]?.id || '')
              setMoveDialogOpen(true)
            }}>
            <FolderInput className="size-3.5" />
            <span>
              {t('history.records.bulkMove')}
              {selectedCount > 0 ? ` (${selectedCount})` : ''}
            </span>
          </Button>
        )}
        {onBulkExport && (
          <Button
            type="button"
            variant="outline"
            className="h-8 gap-1.5 rounded-md px-2.5 text-xs shadow-none"
            disabled={selectedCount === 0}
            loading={exporting}
            loadingIconClassName="size-3.5"
            onClick={() => {
              setExporting(true)
              void onBulkExport().finally(() => setExporting(false))
            }}>
            {!exporting && <FileJson className="size-3.5" />}
            <span>
              {t('history.records.bulkExport')}
              {selectedCount > 0 ? ` (${selectedCount})` : ''}
            </span>
          </Button>
        )}
        {onBulkMerge && (
          <Button
            type="button"
            variant="outline"
            className="h-8 gap-1.5 rounded-md px-2.5 text-xs shadow-none"
            disabled={mergeCandidates.length < 2}
            onClick={() => {
              setMergeDialogKey((key) => key + 1)
              setMergeDialogOpen(true)
            }}>
            <Merge className="size-3.5" />
            <span>
              {t('history.records.bulkMerge')}
              {mergeCandidates.length > 0 ? ` (${mergeCandidates.length})` : ''}
            </span>
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          className="h-8 gap-1.5 rounded-md px-2.5 text-xs text-destructive shadow-none hover:text-destructive"
          disabled={!canBulkDelete}
          onClick={() => void onBulkDelete?.()}>
          <Archive className="size-3.5" />
          <span>
            {t('history.records.bulkArchive')}
            {bulkDeleteCount > 0 ? ` (${bulkDeleteCount})` : ''}
          </span>
        </Button>
        {onBulkDeletePermanently && (
          <Button
            type="button"
            variant="outline"
            className="h-8 gap-1.5 rounded-md px-2.5 text-xs text-destructive shadow-none hover:text-destructive"
            disabled={bulkDeleteCount === 0}
            onClick={() => setDeleteDialogOpen(true)}>
            <Trash2 className="size-3.5" />
            <span>
              {t('common.delete')}
              {bulkDeleteCount > 0 ? ` (${bulkDeleteCount})` : ''}
            </span>
          </Button>
        )}
      </div>

      <ConfirmDialog
        open={moveDialogOpen}
        onOpenChange={setMoveDialogOpen}
        title={t('history.records.bulkMoveTopics.title')}
        description={t('history.records.bulkMoveTopics.description', { count: selectedCount })}
        content={
          <div className="space-y-2">
            <div className="text-muted-foreground text-xs leading-4 font-medium">
              {t('history.records.bulkMoveTopics.target')}
            </div>
            <SelectDropdown
              items={moveTargets}
              selectedId={moveTargetId}
              onSelect={setMoveTargetId}
              placeholder={t('history.records.bulkMoveTopics.placeholder')}
              emptyText={t('history.records.bulkMoveTopics.empty')}
              triggerClassName="h-8 rounded-md border-border-subtle bg-card text-xs shadow-none"
              renderSelected={(target) => <HistoryBulkMoveTargetLabel target={target} />}
              renderItem={(target) => <HistoryBulkMoveTargetLabel target={target} />}
            />
          </div>
        }
        confirmText={t('history.records.bulkMoveTopics.confirm')}
        cancelText={t('common.cancel')}
        onConfirm={async () => {
          if (!selectedMoveTarget) return
          await onBulkMove?.(selectedMoveTarget.id)
          setMoveDialogOpen(false)
        }}
      />

      <ConfirmDialog
        open={deleteDialogOpen}
        onOpenChange={setDeleteDialogOpen}
        title={t('history.records.bulkDeleteTopics.title')}
        description={t('history.records.bulkDeleteTopics.description', { count: bulkDeleteCount })}
        content={
          <p className="text-muted-foreground text-xs">{t('settings.data.trash.permanent_delete.confirm_content')}</p>
        }
        confirmText={t('common.delete')}
        cancelText={t('common.cancel')}
        destructive
        confirmLoading={deleting}
        cancelDisabled={deleting}
        onConfirm={async () => {
          setDeleting(true)
          try {
            await onBulkDeletePermanently?.()
          } finally {
            setDeleting(false)
          }
        }}
      />

      {onBulkMerge && (
        <HistoryMergeDialog
          key={mergeDialogKey}
          open={mergeDialogOpen}
          onOpenChange={setMergeDialogOpen}
          candidates={mergeCandidates}
          onMerge={onBulkMerge}
        />
      )}
    </>
  )
}

const HistoryBulkMoveTargetLabel = ({ target }: { target: HistoryBulkMoveTarget }) => (
  <span className="flex min-w-0 items-center gap-2">
    {target.icon && <span className="flex size-4 shrink-0 items-center justify-center">{target.icon}</span>}
    <span className="truncate">{target.label}</span>
  </span>
)

export default HistoryTopBar
