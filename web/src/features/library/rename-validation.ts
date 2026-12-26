const maxBytes = 240
const encoder = new TextEncoder()

export function renameTarget(input: string, extension = '') {
  return input.trim() + extension.trimEnd()
}

/** Mirror library.ValidName on the submitted name, never just the visible stem. */
export function renameFeedback(input: string, extension = '') {
  const name = renameTarget(input, extension)
  const error = (message: string) => ({ error: message, hint: '' })
  if (!input.trim()) return error('请输入名称')
  const invalid = name.match(/[\\/:*?"<>|]/u)
  if (invalid) return error('不能使用「' + invalid[0] + '」，可换成短横线「-」')
  if (/[\p{Cc}\p{Cf}\p{Cs}]/u.test(name)) return error('请移除名称中的不可见字符')
  if (name.endsWith('.')) return error('名称不能以英文句点结尾')
  const remaining = maxBytes - encoder.encode(name).byteLength
  const scope = extension ? '含后缀' : ''
  if (remaining < 0) return error(`${scope}最多 ${maxBytes} 字节，已超出 ${-remaining} 字节`)
  return { error: '', hint: remaining <= 36 ? `${scope}还可输入 ${remaining} 字节` : '' }
}
