import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'
import LibraryBatchBar from './LibraryBatchBar.vue'

function fixture() {
  return {
    selected: 3,
    visible: 1,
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
  it('reports hidden selections without adding a second set of selection controls', async () => {
    const props = fixture()
    const view = render(LibraryBatchBar, { props })
    expect(screen.getByRole('status')).toHaveTextContent(/已选 3 项\s*本页可见 1 项/)
    expect(screen.queryByRole('button', { name: /已选|全选|反选|清空/ })).not.toBeInTheDocument()
    await view.rerender({ ...props, visible: 3, compact: true })
    expect(screen.getByRole('status')).toHaveTextContent(/^已选 3 项$/)
  })

  it('shows all six actions inline on desktop and keeps eligibility and busy guards', async () => {
    const user = userEvent.setup()
    const props = { ...fixture(), ready: false, saving: true, restoreCount: 0 }
    const view = render(LibraryBatchBar, { props })
    expect(screen.getAllByRole('button').map((action) => action.textContent)).toEqual([
      '抽帧',
      '自动命名',
      '标记已处理',
      '取消标记',
      '还原',
      '删除'
    ])
    expect(button('抽帧所选项')).toHaveAccessibleDescription('符合 1 项')
    expect(button('自动命名所选项')).toBeDisabled()
    await user.click(button('标记已处理'))
    await user.tab()
    expect(button('取消标记')).toHaveFocus()
    expect(button('取消标记')).toHaveAccessibleDescription('符合 2 项')
    expect(button('还原')).toBeDisabled()
    expect(button('删除')).toBeDisabled()
    await user.keyboard('{Enter}')
    expect(view.emitted().mark).toEqual([[true], [false]])
    expect(button('取消标记')).toHaveFocus()
    await view.rerender({ ...props, available: false, saving: false })
    for (const action of screen.getAllByRole('button')) expect(action).toBeDisabled()
  })

  it('keeps the compact actions keyboard accessible and dismisses the menu on outside clicks', async () => {
    const user = userEvent.setup()
    const view = render(LibraryBatchBar, { props: { ...fixture(), compact: true } })
    const launcher = button('批量操作')
    expect(screen.getAllByRole('button')).toHaveLength(1)
    await user.click(launcher)
    expect(button('删除')).toHaveTextContent('删除 3')
    await user.tab()
    expect(button('抽帧所选项')).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(launcher).toHaveFocus()
    expect(launcher).toHaveAttribute('aria-expanded', 'false')
    await user.click(launcher)
    await user.click(button('还原'))
    expect(view.emitted().restore).toEqual([[]])
    expect(launcher).toHaveFocus()
    await user.click(launcher)
    await user.click(document.body)
    expect(launcher).toHaveAttribute('aria-expanded', 'false')
  })
})
