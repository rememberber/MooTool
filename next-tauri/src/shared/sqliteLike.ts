// SQLite LIKE folds only ASCII by default. Match each %-separated fragment
// in order so repeated wildcards cannot cause regular expression backtracking.
export function sqliteContains(keyword: string) {
  const fold = (text: string) => text.replace(/[A-Z]/g, letter => letter.toLowerCase())
  const fragments = fold(keyword).split('%').filter(Boolean).map(part => {
    const escaped = part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/_/g, '.')
    return new RegExp(escaped, 'gsu')
  })
  return (value: string) => {
    if (!fragments.length) return true
    const text = fold(value)
    let start = 0
    for (const fragment of fragments) {
      fragment.lastIndex = start
      if (!fragment.test(text)) return false
      start = fragment.lastIndex
    }
    return true
  }
}
