import { EventEmitter } from 'node:events'
import type { BaseWindow, ContextMenuParams, MenuItemConstructorOptions, WebContents } from 'electron'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { installQuickNoteEditMenu } from './quickNoteEditMenu'

const popup = vi.hoisted(() => vi.fn())
const build = vi.hoisted(() => vi.fn())
vi.mock('electron', () => ({ Menu: { buildFromTemplate: build } }))
beforeEach(() => { vi.clearAllMocks(); build.mockReturnValue({ popup }) })

function fixture() {
  const mainFrame = {}
  let owner: BaseWindow | null
  const window = { isDestroyed: vi.fn(() => false) } as unknown as BaseWindow
  owner = window
  const contents = Object.assign(new EventEmitter(), {
    mainFrame,
    isDestroyed: vi.fn(() => false),
    cut: vi.fn(), copy: vi.fn(), paste: vi.fn(), selectAll: vi.fn()
  })
  installQuickNoteEditMenu(contents as unknown as WebContents, () => owner,
    () => ({ cut: 'Cut', copy: 'Copy', paste: 'Paste', selectAll: 'Select All' }))
  const context: Pick<ContextMenuParams, 'isEditable' | 'formControlType' | 'editFlags' | 'frame' | 'menuSourceType'> = {
    isEditable: true,
    formControlType: 'none', frame: mainFrame as ContextMenuParams['frame'], menuSourceType: 'mouse',
    editFlags: { canCut: true, canCopy: true, canPaste: true, canSelectAll: true, canUndo: false, canRedo: false, canDelete: false, canEditRichly: false }
  }
  const open = (override: Partial<typeof context> = {}) => contents.emit('context-menu', {}, { ...context, ...override })
  const menuItem = (id: string) => (build.mock.calls.at(-1)?.[0] as MenuItemConstructorOptions[]).find(item => item.id === id)!
  const click = (id: string) => Reflect.apply(menuItem(id).click!, null, [])
  return { window, contents, open, context, click, menuItem, setOwner: (value: BaseWindow | null) => { owner = value } }
}

describe('Quick Note native edit context menu', () => {
  it('does not open in non-editable content, ordinary forms, subframes or inactive views', () => {
    const test = fixture()
    test.open({ isEditable: false })
    test.open({ formControlType: 'input-text' })
    test.open({ frame: {} as ContextMenuParams['frame'] })
    test.open({ frame: null })
    test.setOwner(null)
    test.open()
    expect(build).not.toHaveBeenCalled()
  })

  it('dispatches only explicitly selected enabled commands to the original WebContents', () => {
    const test = fixture()
    test.open({ editFlags: { ...test.context.editFlags, canCopy: false, canCut: false } })
    expect(popup).toHaveBeenCalledWith({ window: test.window, frame: test.contents.mainFrame, sourceType: 'mouse' })
    expect(test.menuItem('copy').enabled).toBe(false)
    expect(test.menuItem('cut').enabled).toBe(false)
    expect(test.contents.paste).not.toHaveBeenCalled()
    test.click('copy')
    test.click('cut')
    test.click('paste')
    test.click('selectAll')
    expect(test.contents.copy).not.toHaveBeenCalled()
    expect(test.contents.cut).not.toHaveBeenCalled()
    expect(test.contents.paste).toHaveBeenCalledOnce()
    expect(test.contents.selectAll).toHaveBeenCalledOnce()
  })

  it('rejects a stale menu after moving, reloading or destroying the originating view', () => {
    const test = fixture()
    test.open()
    test.setOwner({ isDestroyed: () => false } as BaseWindow)
    test.click('cut')
    test.setOwner(test.window)
    test.contents.mainFrame = {}
    test.click('cut')
    test.open({ frame: test.contents.mainFrame as ContextMenuParams['frame'] })
    test.contents.isDestroyed.mockReturnValue(true)
    test.click('cut')
    expect(test.contents.cut).not.toHaveBeenCalled()
  })
})
