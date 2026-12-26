import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'
import LibraryBatchBar from './LibraryBatchBar.vue'
import LibrarySelectionMenu from './LibrarySelectionMenu.vue'

function fixture() {
  return {
    selected: 3,
    visible: 1,
    pageSelection: { canSelect: true, canClear: true, onSelect: vi.fn(), onClear: vi.fn() },
    available: true,
    ready: true,
    saving: false,
    compact: false,
    extractCount: 1,
    autoCount: 1,
    markCount: 2,
    restoreCount: 1
  }
}

const button = (name: string | RegExp) => screen.getByRole('button', { name })

describe('LibraryBatchBar', () => {
  it('selects and inverts the current page from the header before a bar exists', async () => {
    const user = userEvent.setup()
    const { pageSelection } = fixture()
    pageSelection.canClear = false
    render(LibrarySelectionMenu, { props: { pageSelection } })
    const trigger = button('选择')
    await user.click(trigger)
    expect(button('清空全部选择')).toBeDisabled()
    await user.click(button('全选本页'))
    expect(pageSelection.onSelect).toHaveBeenCalledExactlyOnceWith(false)
    expect(trigger).toHaveFocus()
    await user.keyboard('{Enter}{Tab}{Tab}')
    expect(button('反选本页')).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(pageSelection.onSelect).toHaveBeenLastCalledWith(true)
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
  })

  it('retains the cross-page count and clears through either affordance', async () => {
    const user = userEvent.setup()
    const props = fixture()
    render(LibraryBatchBar, { props })
    const selection = button(/^已选 3 项\s*本页可见 1 项$/)
    await user.click(selection)
    await user.click(button('清空全部选择'))
    expect(props.pageSelection.onClear).toHaveBeenCalledTimes(1)
    await user.click(button('清空所有页的勾选'))
    expect(props.pageSelection.onClear).toHaveBeenCalledTimes(2)
  })

  it('keeps eligibility, busy guards and both mark directions on the desktop', async () => {
    const user = userEvent.setup()
    const props = { ...fixture(), ready: false, saving: true, restoreCount: 0 }
    const view = render(LibraryBatchBar, { props })
    expect(button('抽帧所选项')).toHaveAccessibleDescription('符合 1 项')
    expect(button('自动命名所选项')).toBeDisabled()
    await user.click(button('标记已处理'))
    await user.click(button('更多'))
    expect(button('还原')).toBeDisabled()
    expect(button('删除')).toBeDisabled()
    await user.click(button('取消标记'))
    expect(view.emitted().mark).toEqual([[true], [false]])
    expect(button('更多')).toHaveFocus()
    await view.rerender({ ...props, available: false, saving: false })
    expect(button('抽帧所选项')).toBeDisabled()
    await user.click(button('更多'))
    expect(button('删除')).toBeDisabled()
  })

  it('keeps the compact actions keyboard accessible and dismisses sibling menus', async () => {
    const user = userEvent.setup()
    const view = render(LibraryBatchBar, { props: { ...fixture(), compact: true } })
    const launcher = button('批量操作')
    await user.click(launcher)
    await user.tab()
    expect(button('抽帧所选项')).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(launcher).toHaveFocus()
    expect(launcher).toHaveAttribute('aria-expanded', 'false')
    await user.click(button(/^已选 /))
    await user.click(launcher)
    expect(button(/^已选 /)).toHaveAttribute('aria-expanded', 'false')
    await user.click(button('还原'))
    expect(view.emitted().restore).toEqual([[]])
    expect(launcher).toHaveFocus()
    await user.click(launcher)
    await user.click(document.body)
    expect(launcher).toHaveAttribute('aria-expanded', 'false')
  })
})
