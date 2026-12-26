import { describe, expect, it } from 'vitest'
import { renameFeedback } from './rename-validation'

describe('renameFeedback', () => {
  it('counts the actual suffix, UTF-8 and multi-code-unit characters', () => {
    expect(renameFeedback('旅'.repeat(78) + 'aa', '.mp4')).toEqual({
      error: '',
      hint: '含后缀还可输入 0 字节'
    })
    expect(renameFeedback('🌊'.repeat(59), '.jpg').error).toBe('')
    expect(renameFeedback('旅'.repeat(79), '.mp4').error).toContain('超出 1 字节')
    expect(renameFeedback('旅'.repeat(79) + 'aaa').hint).toBe('还可输入 0 字节')
    expect(renameFeedback('旅行.2026', '.mp4')).toEqual({ error: '', hint: '' })
  })
  it('identifies the invalid character and suggests a replacement', () => {
    for (const ch of Array.from('/\\:*?"<>|')) {
      expect(renameFeedback('旅行' + ch + '夏').error).toContain('「' + ch + '」')
    }
    expect(renameFeedback('a/b', '.mp4').error).toContain('短横线')
    expect(renameFeedback('a\u200Bb').error).toContain('不可见字符')
    expect(renameFeedback('a\u0001b').error).toContain('不可见字符')
  })
  it('validates the trimmed input before counting the suffix', () => {
    for (const name of ['… ', ' 电影', ' 电影  第一集.mp4 '])
      expect(renameFeedback(name).error).toBe('')
    expect(renameFeedback('  ' + '旅'.repeat(78) + 'aa  ', '.mp4')).toEqual({
      error: '',
      hint: '含后缀还可输入 0 字节'
    })
  })
  it('checks the composed name and requires a non-empty stem', () => {
    for (const name of ['', '   ', '.', '..', '电影.', '电影. '])
      expect(renameFeedback(name).error).toBeTruthy()
    expect(renameFeedback('', '.mp4').error).toBeTruthy()
    expect(renameFeedback('   ', '.mp4').error).toBeTruthy()
    expect(renameFeedback('v2.', '.mp4').error).toBe('')
  })
})
