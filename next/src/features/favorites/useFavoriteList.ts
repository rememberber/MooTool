import { useRef, useState } from 'react'
import type { FavoriteFolderRecord, FavoriteKind, FavoriteRecord } from '@/shared/contracts/favorites'

export function useFavoriteList(kind: FavoriteKind) {
  const [folders, setFolders] = useState<FavoriteFolderRecord[]>([])
  const [folderId, setFolderId] = useState<number>()
  const [items, setItems] = useState<FavoriteRecord[]>([])
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<number[]>([])
  const revision = useRef(0)
  const keyword = query.trim().toLowerCase()
  const records = keyword ? items.filter(item => [item.name, item.value, item.description]
    .some(text => text.toLowerCase().includes(keyword))) : items

  function search(text: string) {
    setQuery(text)
    setSelected([])
  }

  async function load(preferred = folderId) {
    const request = ++revision.current
    const list = await window.mootool.listFavoriteFolders(kind)
    const id = list.find(folder => folder.id === preferred)?.id ?? list[0]?.id
    const next = id === undefined ? [] : await window.mootool.listFavorites(kind, id)
    if (request !== revision.current) return
    setFolders(list)
    setFolderId(id)
    setItems(next)
    if (id !== folderId) search('')
    else setSelected(current => current.filter(value => next.some(item => item.id === value)))
  }

  return { folders, folderId, load, query, filtering: !!keyword, search, records, selected, setSelected }
}
