import { defineMessages } from '../../app/localizedMessages'

export const toolWebviewMessages = defineMessages({
  'zh-CN': {
    'action.detachTool': '在独立窗口中打开“{title}”', 'action.dockTool': '将“{title}”收回到功能区',
    'action.focus': '定位窗口', 'busy.focus': '正在打开独立窗口',
    'placement.closed': '未启动', 'placement.docked': '已停靠', 'placement.detached': '独立窗口',
    'loads': '加载 {count}', 'waiting.state': '等待工具状态上报', 'action.start': '启动', 'action.detach': '在独立窗口中打开',
    'action.dock': '收回到功能区', 'action.close': '关闭{title}', 'busy.start': '正在启动', 'busy.detach': '正在分离',
    'busy.dock': '正在收回', 'busy.close': '正在关闭', 'area': '{title}原生 WebView 区域',
    'detached.title': '{title} 已在独立窗口中打开', 'detached.detail': '关闭独立窗口后，此功能会自动回到这里。',
    'closed.title': '{title}已关闭', 'closed.detail': '点击“启动”创建新的工具会话。',
    'action.reload': '重新加载', 'busy.reload': '正在重新加载', 'recovery.loading': '正在恢复{title}',
    'recovery.failed': '工具页面意外退出', 'recovery.detail': '自动恢复未成功。可以重新加载。已保存的草稿会按原有机制恢复，崩溃前未保存的内容可能丢失。',
    'session.label': '会话：', 'session.waiting': '等待{title}上报', 'state.label': '状态：',
    'action.manage': '管理{title}窗口', 'debug.placement': '位置', 'debug.loads': '加载次数', 'debug.session': '会话',
    'error.containerNotReady': '工具 WebView 容器尚未就绪'
  },
  'en-US': {
    'action.detachTool': 'Open {title} in a separate window', 'action.dockTool': 'Return {title} to the workspace',
    'action.focus': 'Find window', 'busy.focus': 'Focusing window',
    'placement.closed': 'Not started', 'placement.docked': 'Docked', 'placement.detached': 'Detached window',
    'loads': 'Loads {count}', 'waiting.state': 'Waiting for tool status', 'action.start': 'Start', 'action.detach': 'Open in a separate window',
    'action.dock': 'Return to workspace', 'action.close': 'Close {title}', 'busy.start': 'Starting', 'busy.detach': 'Detaching',
    'busy.dock': 'Docking', 'busy.close': 'Closing', 'area': '{title} native WebView area',
    'detached.title': '{title} is open in a separate window', 'detached.detail': 'Close the separate window to return this tool here automatically.',
    'closed.title': '{title} closed', 'closed.detail': 'Click “Start” to create a new tool session.',
    'action.reload': 'Reload', 'busy.reload': 'Reloading', 'recovery.loading': 'Restoring {title}',
    'recovery.failed': 'The tool page exited unexpectedly', 'recovery.detail': 'Automatic recovery failed. Reload to restore saved drafts. Unsaved changes may have been lost.',
    'session.label': 'Session:', 'session.waiting': 'Waiting for {title} report', 'state.label': 'State:',
    'action.manage': 'Manage {title} window', 'debug.placement': 'Placement', 'debug.loads': 'Loads', 'debug.session': 'Session',
    'error.containerNotReady': 'The tool WebView container is not ready'
  },
  'ja-JP': {
    'action.detachTool': '{title} を別ウィンドウで開く', 'action.dockTool': '{title} をワークスペースに戻す',
    'action.focus': 'ウィンドウを表示', 'busy.focus': 'ウィンドウを表示中',
    'placement.closed': '未起動', 'placement.docked': 'ドッキング中', 'placement.detached': '別ウィンドウ',
    'loads': '読み込み {count}', 'waiting.state': 'ツール状態の報告を待機中', 'action.start': '起動', 'action.detach': '別ウィンドウで開く',
    'action.dock': 'ワークスペースに戻す', 'action.close': '{title} を閉じる', 'busy.start': '起動中', 'busy.detach': '切り離し中',
    'busy.dock': '戻しています', 'busy.close': '終了中', 'area': '{title} ネイティブ WebView 領域',
    'detached.title': '{title} は別ウィンドウで開いています', 'detached.detail': '別ウィンドウを閉じると、このツールは自動的にここへ戻ります。',
    'closed.title': '{title} は閉じています', 'closed.detail': '「起動」をクリックして新しいツールセッションを作成します。',
    'action.reload': '再読み込み', 'busy.reload': '再読み込み中', 'recovery.loading': '{title} を復旧中',
    'recovery.failed': 'ツールのページが予期せず終了しました', 'recovery.detail': '自動復旧できませんでした。再読み込みすると保存済みの下書きを復元します。未保存の変更は失われた可能性があります。',
    'session.label': 'セッション：', 'session.waiting': '{title} の報告を待機中', 'state.label': '状態：',
    'action.manage': '{title} ウィンドウを管理', 'debug.placement': '位置', 'debug.loads': '読み込み回数', 'debug.session': 'セッション',
    'error.containerNotReady': 'ツール WebView コンテナーの準備ができていません'
  }
})
