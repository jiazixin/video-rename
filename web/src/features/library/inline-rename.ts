import { ApiError } from '../../app/api'
import { errorText } from '../../app/errors'
import { computed, ref, nextTick, shallowReactive } from 'vue'
import { useApi } from '../../app/use-api'
import type { Entry } from '../../app/contracts'
import { renameFeedback, renameTarget } from './rename-validation'
import { nameWithoutExtension, normalizedExtension } from './entry-types'

export function useInlineRename(options: { beforeSave: () => void; onSaved: () => Promise<void> }) {
  const { api } = useApi()
  const inlineFullName = ref(false)
  const inlineEntry = ref<Entry>(),
    inlineInput = ref<HTMLInputElement>(),
    inlineName = ref(''),
    inlineExtension = ref(''),
    inlineETag = ref(''),
    inlineSaving = ref(false),
    submissionError = ref('')
  const suffix = computed(() => (inlineFullName.value ? '' : inlineExtension.value))
  const targetName = computed(() => renameTarget(inlineName.value, suffix.value))
  const feedback = computed(() => renameFeedback(inlineName.value, suffix.value))
  const conflictName = ref('')
  const conflict = computed(
    () => !!inlineEntry.value && conflictName.value === targetName.value && !!conflictName.value
  )
  const inlineError = computed(
    () =>
      feedback.value.error ||
      (conflict.value ? '目标已存在，原文件未改名。请换一个名称。' : submissionError.value)
  )
  const inlineHint = computed(() => feedback.value.hint)
  // Never write names to browser storage or reuse a draft on a changed entry.
  const drafts = shallowReactive(
    new Map<number, { etag: string; original: string; value: string; full: boolean }>()
  )
  function draftFor(entry: Entry) {
    const draft = drafts.get(entry.id)
    if (draft?.etag === entry.etag && draft.original === entry.name) return draft
  }
  function setInlineInput(el: unknown) {
    inlineInput.value = el instanceof HTMLInputElement ? el : undefined
  }
  function finishInlineRename() {
    if (inlineSaving.value) return
    const id = inlineEntry.value?.id
    if (id) drafts.delete(id)
    inlineEntry.value = undefined
    submissionError.value = ''
    void nextTick(() => {
      if (id)
        document
          .querySelector<HTMLElement>(`[data-entry-id="${id}"] .inline-rename-trigger`)
          ?.focus({ preventScroll: true })
    })
  }
  function cancelInlineRename() {
    if (inlineSaving.value) return
    const entry = inlineEntry.value
    if (!entry) return
    const stem = nameWithoutExtension(entry.name)
    const initial = stem + (inlineFullName.value ? inlineExtension.value : '')
    drafts.delete(entry.id)
    if (inlineName.value !== initial) {
      drafts.set(entry.id, {
        etag: inlineETag.value,
        original: entry.name,
        value: inlineName.value,
        full: inlineFullName.value
      })
      const oldest = drafts.keys().next().value
      if (drafts.size > 20 && oldest !== undefined) drafts.delete(oldest)
    }
    inlineEntry.value = undefined
    submissionError.value = ''
  }
  async function beginInlineRename(e: Entry) {
    if (e.kind !== 'file' || inlineSaving.value) return
    cancelInlineRename()
    const draft = draftFor(e)
    composing = false
    inlineFullName.value = draft?.full ?? false
    conflictName.value = ''
    inlineEntry.value = e
    inlineETag.value = e.etag
    submissionError.value = ''
    inlineExtension.value = normalizedExtension(e.name)
    inlineName.value = draft?.value ?? nameWithoutExtension(e.name)
    await nextTick()
    inlineInput.value?.focus()
    if (draft)
      inlineInput.value?.setSelectionRange(inlineName.value.length, inlineName.value.length)
    else inlineInput.value?.select()
  }
  async function editInlineExtension() {
    if (inlineSaving.value) return
    // Move focus before removing the suffix button so keyboard activation does
    // not look like leaving the editor.
    inlineInput.value?.focus()
    const start = inlineName.value.length + 1
    inlineName.value += inlineExtension.value
    inlineFullName.value = true
    await nextTick()
    inlineInput.value?.focus()
    inlineInput.value?.setSelectionRange(start, inlineName.value.length)
  }
  function inlineFocusOut(event: FocusEvent) {
    if (
      event.relatedTarget instanceof Node &&
      (event.currentTarget as HTMLElement).contains(event.relatedTarget)
    )
      return
    cancelInlineRename()
  }
  // Enter and Escape first belong to the input method while it owns a candidate.
  let composing = false
  function composingName(event: CompositionEvent) {
    composing = event.type === 'compositionstart'
  }
  function inlineKeydown(event: KeyboardEvent) {
    if (event.isComposing || composing) return
    if (event.key === 'Escape') {
      event.preventDefault()
      finishInlineRename()
    } else if (event.key === 'Enter' && event.target === inlineInput.value) {
      event.preventDefault()
      void saveInlineRename()
    }
  }
  async function saveInlineRename() {
    const e = inlineEntry.value
    if (!e || composing || inlineSaving.value) return
    if (feedback.value.error || conflict.value) {
      inlineInput.value?.focus()
      return
    }
    const name = targetName.value
    if (name === e.name) {
      finishInlineRename()
      return
    }
    inlineSaving.value = true
    submissionError.value = ''
    options.beforeSave()
    try {
      await api<unknown>(`/entries/${e.id}/rename`, {
        method: 'POST',
        feedback: 'inline',
        headers: { 'If-Match': inlineETag.value },
        body: {
          name
        }
      })
      await options.onSaved()
    } catch (err) {
      if (err instanceof ApiError && err.code === 'rename_conflict') conflictName.value = name
      else submissionError.value = errorText(err)
    } finally {
      inlineSaving.value = false
    }
    if (inlineError.value) {
      await nextTick()
      inlineInput.value?.focus()
    } else finishInlineRename()
  }

  return {
    inlineFullName,
    inlineEntry,
    inlineName,
    inlineExtension,
    inlineSaving,
    inlineError,
    inlineHint,
    conflict,
    submissionError,
    draftFor,
    setInlineInput,
    finishInlineRename,
    cancelInlineRename,
    beginInlineRename,
    editInlineExtension,
    inlineFocusOut,
    inlineKeydown,
    composingName,
    saveInlineRename
  }
}
