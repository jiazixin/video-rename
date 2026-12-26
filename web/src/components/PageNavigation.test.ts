import { render, screen } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import PageNavigation from './PageNavigation.vue'

describe('PageNavigation', () => {
  it('centers numbered links around the current page and clamps them at either end', async () => {
    const user = userEvent.setup()
    const change = vi.fn()
    const view = render(PageNavigation, {
      props: { page: 1, totalPages: 10, numbered: true, onChange: change }
    })
    const links = () =>
      screen.getAllByRole('button', { name: /^第 \d+ 页$/ }).map((button) => button.textContent)
    expect(links()).toEqual(['2', '3', '4', '5'])
    expect(screen.getByRole('button', { name: '首页' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: '第 5 页' }))
    expect(change).toHaveBeenCalledExactlyOnceWith(5)
    await view.rerender({ page: 5 })
    expect(links()).toEqual(['3', '4', '6', '7'])
    await user.click(screen.getByRole('button', { name: '末页' }))
    expect(change).toHaveBeenLastCalledWith(10)
    await view.rerender({ page: 10 })
    expect(links()).toEqual(['6', '7', '8', '9'])
    expect(screen.getByRole('button', { name: '末页' })).toBeDisabled()
    await view.rerender({ disabled: true })
    for (const button of screen.getAllByRole('button')) expect(button).toBeDisabled()
    expect(screen.getByRole('textbox')).toBeDisabled()
  })

  it('allows editing the numbered current page, including jump validation and cancellation', async () => {
    const user = userEvent.setup()
    const change = vi.fn()
    render(PageNavigation, { props: { page: 3, totalPages: 8, numbered: true, onChange: change } })
    const input = screen.getByRole('textbox', { name: '跳转页码' })
    await user.click(input)
    await user.keyboard('9')
    await user.click(screen.getByRole('button', { name: '跳转' }))
    expect(input).toHaveAccessibleDescription('请输入 1–8 之间的整数页码')
    expect(change).not.toHaveBeenCalled()
    await user.click(input)
    await user.keyboard('{Escape}')
    expect(input).toHaveValue('3')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await user.clear(input)
    await user.type(input, '8{Enter}')
    expect(change).toHaveBeenCalledExactlyOnceWith(8)
  })

  it('validates jumps and supports Enter and Escape without changing selection on invalid input', async () => {
    const user = userEvent.setup()
    const change = vi.fn()
    render(PageNavigation, { props: { page: 2, totalPages: 5, onChange: change } })
    const input = screen.getByRole('textbox', { name: '跳转页码' })
    await user.clear(input)
    await user.type(input, '9{Enter}')
    expect(screen.getByRole('alert')).toHaveTextContent('请输入 1–5 之间的整数页码')
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(change).not.toHaveBeenCalled()
    await user.keyboard('{Escape}')
    expect(input).toHaveValue('2')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await user.clear(input)
    await user.type(input, '4{Enter}')
    expect(change).toHaveBeenCalledExactlyOnceWith(4)
  })

  it('disables navigation while loading and at empty-list boundaries', async () => {
    const view = render(PageNavigation, {
      props: { page: 1, totalPages: 0 }
    })
    for (const button of screen.getAllByRole('button')) expect(button).toBeDisabled()
    expect(screen.getByRole('textbox')).toBeDisabled()
    await view.rerender({ page: 2, totalPages: 5, disabled: true })
    for (const button of screen.getAllByRole('button')) expect(button).toBeDisabled()
  })
})
