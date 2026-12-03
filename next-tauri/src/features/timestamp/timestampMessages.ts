import { defineMessages } from '../../app/localizedMessages'

export const timestampMessages = defineMessages({
  'zh-CN': {
    'title': '时间转换', 'session.label': '会话', 'unit.second': '秒 (s)', 'unit.millisecond': '毫秒 (ms)', 'notice.ready': '时间转换器已就绪',
    'notice.toLocal': '已转换为 {zone} 时间', 'notice.toTimestamp': '已转换为 Unix 时间戳', 'notice.copied': '已复制', 'action.closeFeedback': '关闭提示',
    'error.clipboard': '复制失败，请检查剪贴板权限', 'error.timestamp': '请输入有效的 Unix 时间戳', 'error.localTime': '请按 yyyy-MM-dd HH:mm:ss 输入有效时间', 'error.timestampInteger': '时间戳必须是整数', 'error.safeRange': '时间戳超出安全范围',
    'error.invalidTimestamp': '无效时间戳：{detail}', 'error.localFormat': '本地时间必须使用 YYYY-MM-DD HH:mm:ss，并且在所选时区中有效',
    'error.invalidZone': '无效时区：{zone}', 'timezone.invalid': '无效', 'current.heading': '当前时间', 'current.title': '当前时间 · {zone}',
    'current.unix': '时间戳 (Unix)', 'current.local': '本地时间', 'field.timezone': '时区', 'field.timestamp': '时间戳 (Unix)', 'action.toLocal': '转为本地时间',
    'action.toTimestamp': '转为时间戳', 'action.now': '使用现在', 'action.history': '历史', 'action.clock': '大屏时钟', 'action.closeClock': '退出大屏时钟', 'action.copy': '复制', 'action.copyValue': '复制{label}', 'format.hint': '格式：yyyy-MM-dd HH:mm:ss', 'field.local': '本地时间 · {zone}', 'detail.weekday': '星期',
    'detail.offset': 'UTC 偏移', 'footer.capabilities': 'Unix 秒/毫秒自动识别 · IANA 时区 · DST 感知',
    'report.error': '时间转换状态上报失败：{error}', 'host.loading': '正在加载时间转换…'
  },
  'en-US': {
    'title': 'Time Converter', 'session.label': 'Session', 'unit.second': 'Seconds (s)', 'unit.millisecond': 'Milliseconds (ms)', 'notice.ready': 'Time converter is ready',
    'notice.toLocal': 'Converted to {zone} time', 'notice.toTimestamp': 'Converted to Unix timestamp', 'notice.copied': 'Copied', 'action.closeFeedback': 'Dismiss message',
    'error.clipboard': 'Copy failed; check clipboard permission', 'error.timestamp': 'Enter a valid Unix timestamp', 'error.localTime': 'Enter a valid time in yyyy-MM-dd HH:mm:ss format', 'error.timestampInteger': 'Timestamp must be an integer', 'error.safeRange': 'Timestamp exceeds the safe range',
    'error.invalidTimestamp': 'Invalid timestamp: {detail}', 'error.localFormat': 'Local time must use YYYY-MM-DD HH:mm:ss and be valid in the selected timezone',
    'error.invalidZone': 'Invalid timezone: {zone}', 'timezone.invalid': 'invalid', 'current.heading': 'Current time', 'current.title': 'Current time · {zone}',
    'current.unix': 'Unix timestamp', 'current.local': 'Local time', 'field.timezone': 'Time zone', 'field.timestamp': 'Unix timestamp', 'action.toLocal': 'Convert to local time',
    'action.toTimestamp': 'Convert to timestamp', 'action.now': 'Use now', 'action.history': 'History', 'action.clock': 'Full-screen clock', 'action.closeClock': 'Exit full-screen clock', 'action.copy': 'Copy', 'action.copyValue': 'Copy {label}', 'format.hint': 'Format: yyyy-MM-dd HH:mm:ss', 'field.local': 'Local time · {zone}', 'detail.weekday': 'Weekday',
    'detail.offset': 'UTC offset', 'footer.capabilities': 'Automatic Unix second/millisecond detection · IANA timezones · DST aware',
    'report.error': 'Time Converter status reporting failed: {error}', 'host.loading': 'Loading Time Converter…'
  },
  'ja-JP': {
    'title': '時刻変換', 'session.label': 'セッション', 'unit.second': '秒 (s)', 'unit.millisecond': 'ミリ秒 (ms)', 'notice.ready': '時刻変換の準備ができました',
    'notice.toLocal': '{zone} の時刻に変換しました', 'notice.toTimestamp': 'Unix タイムスタンプに変換しました', 'notice.copied': 'コピーしました', 'action.closeFeedback': '通知を閉じる',
    'error.clipboard': 'コピーに失敗しました。クリップボード権限を確認してください', 'error.timestamp': '有効な Unix タイムスタンプを入力してください', 'error.localTime': 'yyyy-MM-dd HH:mm:ss 形式の時刻を入力してください', 'error.timestampInteger': 'タイムスタンプは整数にしてください', 'error.safeRange': 'タイムスタンプが安全な範囲を超えています',
    'error.invalidTimestamp': '無効なタイムスタンプです：{detail}', 'error.localFormat': 'ローカル時刻は YYYY-MM-DD HH:mm:ss を使用し、選択したタイムゾーンで有効な必要があります',
    'error.invalidZone': '無効なタイムゾーンです：{zone}', 'timezone.invalid': '無効', 'current.heading': '現在時刻', 'current.title': '現在時刻 · {zone}',
    'current.unix': 'Unix タイムスタンプ', 'current.local': 'ローカル時刻', 'field.timezone': 'タイムゾーン', 'field.timestamp': 'Unix タイムスタンプ', 'action.toLocal': 'ローカル時刻に変換',
    'action.toTimestamp': 'タイムスタンプに変換', 'action.now': '現在時刻を使用', 'action.history': '履歴', 'action.clock': '全画面時計', 'action.closeClock': '全画面時計を閉じる', 'action.copy': 'コピー', 'action.copyValue': '{label} をコピー', 'format.hint': '形式: yyyy-MM-dd HH:mm:ss', 'field.local': 'ローカル時刻 · {zone}', 'detail.weekday': '曜日',
    'detail.offset': 'UTC オフセット', 'footer.capabilities': 'Unix 秒/ミリ秒の自動判定 · IANA タイムゾーン · DST 対応',
    'report.error': '時刻変換状態の報告に失敗しました：{error}', 'host.loading': '時刻変換を読み込み中…'
  }
})
