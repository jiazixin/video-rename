type Profile = { id: number; title: string; deleted?: boolean; model?: string }

/** Distinguish repeated titles by stable ID, even after a filter hides a namesake. */
export function profileLabeler(rows: readonly Profile[], showModel = false) {
  const counts = new Map<string, number>()
  for (const row of rows) counts.set(row.title, (counts.get(row.title) ?? 0) + 1)
  return (row: Profile) => {
    const name = row.title || `配置 #${row.id}`
    if (row.deleted) return `${row.title || '配置'}（已删除 · #${row.id}）`
    const repeated = !!row.title && (counts.get(row.title) ?? 0) > 1
    const label = repeated ? `${name}（#${row.id}）` : name
    return (showModel || repeated) && row.model ? `${label} · ${row.model}` : label
  }
}
