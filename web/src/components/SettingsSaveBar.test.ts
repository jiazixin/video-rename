import { render, screen, within } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import SettingsSaveBar from './SettingsSaveBar.vue'

const props = { label: '保存抽帧设置', hint: '保存后用于新建任务。', dirty: false, busy: false }

function fixture() {
  const form = document.createElement('form')
  document.body.append(form)
  const submit = vi.fn((event: SubmitEvent) => {
    event.preventDefault()
  })
  form.addEventListener('submit', submit)
  const discard = vi.fn()
  const view = render(SettingsSaveBar, {
    container: form,
    props: { ...props, onDiscard: discard },
    slots: { actions: '<button type="button">额外操作</button>' }
  })
  const bar = within(screen.getByRole('region', { name: '顶部保存栏' }))
  const save = bar.getByRole('button', { name: props.label })
  const reset = bar.getByRole('button', { name: '放弃修改' })
  return { view, form, submit, discard, bar, save, reset }
}

describe('SettingsSaveBar', () => {
  it('keeps submit and discard separate and reports errors inside the bar', async () => {
    const user = userEvent.setup()
    const { view, submit, discard, bar, save, reset } = fixture()
    expect(bar.getByRole('status')).toHaveTextContent('设置已同步')
    expect(bar.getByText(props.hint)).toBeVisible()
    expect(save).toBeDisabled()
    expect(reset).toBeDisabled()
    expect(bar.getByRole('button', { name: '额外操作' })).toBeEnabled()
    await view.rerender({ dirty: true, summary: '一项待保存', error: '保存失败' })
    expect(bar.getByRole('status')).toHaveTextContent('一项待保存')
    expect(bar.getByRole('alert')).toHaveTextContent('保存失败')
    await user.click(reset)
    expect(discard).toHaveBeenCalledOnce()
    expect(submit).not.toHaveBeenCalled()
    await user.click(save)
    expect(submit.mock.calls[0]?.[0].submitter).toBe(save)
    await view.rerender({ busy: true, error: '' })
    expect(bar.queryByRole('alert')).toBeNull()
    expect(save).toBeDisabled()
    expect(reset).toBeDisabled()
    await view.rerender({ busy: false, blocked: true })
    expect(save).toBeDisabled()
    expect(reset).toBeEnabled()
  })

  it('uses native validation for both shortcuts and ignores dialogs and inactive forms', async () => {
    const user = userEvent.setup()
    const { form, view, submit } = fixture()
    const input = document.createElement('input')
    input.required = true
    form.append(input)
    await user.type(input, '1')
    await user.keyboard('{Control>}s{/Control}')
    expect(submit).not.toHaveBeenCalled()
    await view.rerender({ dirty: true })
    await user.clear(input)
    await user.keyboard('{Meta>}s{/Meta}')
    expect(submit).not.toHaveBeenCalled()
    await user.type(input, '2')
    await user.keyboard('{Control>}s{/Control}{Meta>}s{/Meta}')
    expect(submit).toHaveBeenCalledTimes(2)
    const dialog = document.createElement('section')
    dialog.setAttribute('role', 'dialog')
    dialog.setAttribute('aria-modal', 'true')
    form.append(dialog)
    await user.keyboard('{Control>}s{/Control}')
    dialog.remove()
    await view.rerender({ busy: true })
    await user.keyboard('{Meta>}s{/Meta}')
    expect(submit).toHaveBeenCalledTimes(2)
    await view.rerender({ busy: false })
    const remove = vi.spyOn(document, 'removeEventListener')
    view.unmount()
    expect(remove).toHaveBeenCalledWith('keydown', expect.any(Function))
    remove.mockRestore()
  })

  it('scrolls obscured fields on programmatic focus but not during a pointer click', () => {
    const { form } = fixture()
    const barElement = screen.getByRole('region', { name: '顶部保存栏' })
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = '下拉触发器'
    form.append(button)
    const scrollIntoView = vi.fn()
    button.scrollIntoView = scrollIntoView
    vi.spyOn(barElement, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 800, 80))
    vi.spyOn(button, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 40, 200, 38))

    // Pointer press should not yank the target away before click finishes.
    button.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    button.focus()
    expect(scrollIntoView).not.toHaveBeenCalled()
    window.dispatchEvent(new Event('pointerup'))

    button.blur()
    button.focus()
    expect(scrollIntoView).toHaveBeenCalledOnce()
  })
})
