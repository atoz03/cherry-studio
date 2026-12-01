import { type ReactNode, useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'

import { isMac } from '@renderer/utils/platform'

import type { HistoryRecordDescriptor } from '../historyRecordsDescriptor'
import type { HistoryRecordsController } from '../useHistoryRecordsController'
import { HistoryRecordList } from './HistoryRecordList'
import HistoryTopBar from './HistoryTopBar'

interface HistoryRecordsContentProps<T> {
  descriptor: HistoryRecordDescriptor<T>
  controller: HistoryRecordsController<T>
  isLoading: boolean
  /** Leading navbar slot (the shared sidebar toggle), mirrors ConversationResourceView. */
  toolbarLeading?: ReactNode
  /** Mode-specific controls placed after the filters. */
  toolbarExtra?: ReactNode
  /** Mode-specific content between the toolbar and the list. */
  subheader?: ReactNode
}

/** ToB list surface: one top bar (toggle · search · filters · bulk actions) above a virtualized table. */
export function HistoryRecordsContent<T>({
  descriptor,
  controller,
  isLoading,
  toolbarLeading,
  toolbarExtra,
  subheader
}: HistoryRecordsContentProps<T>) {
  const { t } = useTranslation()
  const contentRef = useRef<HTMLElement>(null)
  const { selectedItems, selectionDisabled, toggleSelectAll } = controller
  const { getId, getName } = descriptor
  const mergeCandidates = useMemo(
    () => selectedItems.map((item) => ({ id: getId(item), label: getName(item) })),
    [getId, getName, selectedItems]
  )

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        selectionDisabled ||
        !(isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey) ||
        event.shiftKey ||
        event.altKey ||
        event.key.toLowerCase() !== 'a'
      )
        return

      const target = event.target
      if (!(target instanceof HTMLElement)) return
      if (target !== document.body && !contentRef.current?.contains(target)) return
      if (target.isContentEditable) return
      if (
        !target.closest('[data-history-selection-checkbox], [data-history-record-title]') &&
        target.closest('a[href], button, input, select, textarea, [role="button"], [role="menuitem"]')
      )
        return

      event.preventDefault()
      event.stopPropagation()
      toggleSelectAll(true)
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [selectionDisabled, toggleSelectAll])

  return (
    <section
      ref={contentRef}
      className="flex min-h-0 flex-1 flex-col overflow-hidden bg-card pb-3 text-card-foreground"
      aria-label={t('history.records.shortTitle')}>
      <HistoryTopBar
        mode={descriptor.mode}
        toolbarLeading={toolbarLeading}
        searchText={controller.searchText}
        searchPlaceholder={descriptor.strings.searchPlaceholder}
        onSearchTextChange={controller.setSearchText}
        selectedSourceId={controller.selectedSourceId}
        onSourceSelect={controller.setSelectedSourceId}
        renderSourceFilter={descriptor.renderSourceFilter}
        statusOptions={descriptor.statusOptions}
        statusLabel={t('history.records.filter.statusLabel')}
        statusPlaceholder={t('history.records.filter.statusPlaceholder')}
        selectedStatus={controller.selectedStatus}
        onStatusSelect={controller.setSelectedStatus}
        toolbarExtra={toolbarExtra}
        selectedCount={controller.selectedCount}
        bulkDeleteCount={controller.bulkDeleteCount}
        bulkMoveTargets={descriptor.bulkMoveTargets}
        onBulkDelete={controller.handleBulkDelete}
        onBulkMove={descriptor.onBulkMove ? controller.handleBulkMove : undefined}
        onBulkExport={descriptor.onBulkExport ? controller.handleBulkExport : undefined}
        onBulkDeletePermanently={
          descriptor.onBulkDeletePermanently ? controller.handleBulkDeletePermanently : undefined
        }
        mergeCandidates={mergeCandidates}
        onBulkMerge={descriptor.onBulkMerge ? controller.handleBulkMerge : undefined}
      />
      {subheader}

      <HistoryRecordList
        descriptor={descriptor}
        items={controller.visibleItems}
        isLoading={isLoading}
        isSelected={controller.isSelected}
        selectAllState={controller.selectAllState}
        selectionDisabled={controller.selectionDisabled}
        onToggleSelection={controller.toggleSelection}
        onToggleSelectAll={controller.toggleSelectAll}
        onTogglePin={controller.handleTogglePin}
      />
    </section>
  )
}
