import { describe, expect, it } from 'vitest'
import { changedPlan, initialPagePlan, movePage, removePage, rotatePage } from './pdfOrganizePlan'

describe('PDF page review plan', () => {
  it('moves and rotates selected pages without mutating original or invalidating page identity', () => {
    const initial = initialPagePlan(3)
    expect(changedPlan(initial, 3)).toBe(false)
    const moved = movePage(initial, 2, -1)
    expect(moved.map(page => page.page)).toEqual([2, 1, 3])
    expect(initial.map(page => page.page)).toEqual([1, 2, 3])
    expect(movePage(moved, 2, -1)).toBe(moved)
    const rotated = rotatePage(moved, 2, -90)
    expect(rotated[0]).toEqual({ page: 2, rotation: 270 })
    expect(rotatePage(rotated, 2, 90)).toEqual(moved)
    expect(changedPlan(rotated, 3)).toBe(true)
  })
  it('chooses a surviving page after delete and refuses an empty plan', () => {
    const first = removePage(initialPagePlan(3), 2)
    expect(first).toEqual({ pages: [{ page: 1, rotation: 0 }, { page: 3, rotation: 0 }], selected: 3 })
    const second = removePage(first.pages, 3)
    expect(second.selected).toBe(1)
    expect(removePage(second.pages, 1)).toEqual(second)
  })
})
