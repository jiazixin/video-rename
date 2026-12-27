import { onScopeDispose, ref, type Ref } from 'vue'

type StickyHeaderElements = {
  /** The sticky controls whose height moves the header. */
  fixedControls: Ref<HTMLElement | undefined>
  /** Filters and pagination can scroll away on small screens. */
  optionsPanel: Ref<HTMLElement | undefined>
  /** The scrolling table whose column widths the header copies. */
  fileTable: Ref<HTMLTableElement | undefined>
  /** The horizontally scrolling header copy. */
  headerScroll: Ref<HTMLElement | undefined>
}

// Keep the visible header in the sticky controls. Only column geometry changes
// need measuring; vertical scrolling is handled entirely by CSS.
export function useStickyHeader({
  fixedControls,
  optionsPanel,
  fileTable,
  headerScroll
}: StickyHeaderElements) {
  const headerColumns = ref<number[]>([]),
    scrollAwayHeight = ref(0),
    headerWidth = ref(0),
    tableOverflows = ref(false)
  let layoutObserver: ResizeObserver | undefined,
    headerFrame = 0
  function updateHeaderLayout() {
    headerFrame = 0
    const panel = optionsPanel.value
    // Short screens put the selection row last. Keep it reachable as the filters scroll away.
    const selection = panel?.querySelector('.selecting .summary')
    scrollAwayHeight.value =
      panel && selection
        ? selection.getBoundingClientRect().top - panel.getBoundingClientRect().top
        : (panel?.offsetHeight ?? 0)
    const table = fileTable.value,
      head = table?.tHead
    const row = head?.rows[0]
    if (!table || !row) return
    headerColumns.value = Array.from(row.cells, (cell) => cell.getBoundingClientRect().width)
    headerWidth.value = table.getBoundingClientRect().width
    const scroller = table.parentElement
    if (scroller) {
      tableOverflows.value = scroller.scrollWidth > scroller.clientWidth
      if (headerScroll.value) headerScroll.value.scrollLeft = scroller.scrollLeft
    }
  }
  function scheduleHeaderLayout() {
    if (!headerFrame) headerFrame = requestAnimationFrame(updateHeaderLayout)
  }
  function syncTableScroll(event: Event) {
    const source = event.currentTarget as HTMLElement
    const target =
      source === headerScroll.value ? fileTable.value?.parentElement : headerScroll.value
    if (target && target.scrollLeft !== source.scrollLeft) target.scrollLeft = source.scrollLeft
  }
  function observeLayout() {
    stopObservingLayout()
    layoutObserver = new ResizeObserver(scheduleHeaderLayout)
    if (optionsPanel.value) layoutObserver.observe(optionsPanel.value)
    if (fixedControls.value) layoutObserver.observe(fixedControls.value)
    if (fileTable.value) {
      layoutObserver.observe(fileTable.value)
      if (fileTable.value.parentElement) layoutObserver.observe(fileTable.value.parentElement)
      // A font load or inline editor can redistribute columns without resizing the table.
      for (const cell of fileTable.value.tHead?.rows[0]?.cells ?? []) layoutObserver.observe(cell)
    }
    scheduleHeaderLayout()
  }
  function stopObservingLayout() {
    layoutObserver?.disconnect()
    layoutObserver = undefined
    cancelAnimationFrame(headerFrame)
    headerFrame = 0
  }
  onScopeDispose(stopObservingLayout)
  return {
    headerColumns,
    scrollAwayHeight,
    headerWidth,
    tableOverflows,
    scheduleHeaderLayout,
    syncTableScroll,
    observeLayout,
    stopObservingLayout
  }
}
