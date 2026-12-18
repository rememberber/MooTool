import { useState } from 'react'
import type { NamedFavorite } from '../../platform/contracts/localData'

export function useFavoriteList() {
  const [items, setItems] = useState<NamedFavorite[]>([])
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<number[]>([])
  const keyword = query.trim().toLowerCase()

  function matches(item: NamedFavorite) {
    return [item.name, item.value, item.description].some(text => text.toLowerCase().includes(keyword))
  }

  function search(value: string) {
    setQuery(value)
    setSelected([])
  }

  function replace(items: NamedFavorite[], changedFolder: boolean) {
    setItems(items)
    if (changedFolder) search('')
    else {
      const visible = new Set(items.filter(matches).map(item => item.id))
      setSelected(current => current.filter(id => visible.has(id)))
    }
  }

  return {
    query, search, filtering: !!keyword, replace, selected, setSelected,
    records: keyword ? items.filter(matches) : items
  }
}
