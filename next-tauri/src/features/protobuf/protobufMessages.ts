import { defineMessages } from '../../app/localizedMessages'

export const protobufMessages = defineMessages({
  'zh-CN': {
    'notice.encoded': 'JSON 已编码为 Protobuf', 'notice.decoded': 'Protobuf 已解码为 JSON',
    'notice.inspected': 'Wire 字段结构已解析', 'error.clipboard': '复制失败，请检查剪贴板权限',
    'error.jsonParse': 'JSON 解析失败：{detail}', 'error.jsonObject': '消息 JSON 顶层必须是对象', 'error.messageConvert': '消息转换失败：{detail}',
    'error.messageValidate': '消息校验失败：{detail}', 'error.decode': 'Protobuf 解码失败：{detail}', 'error.wireTag': 'Wire 数据包含无效 tag 0',
    'error.hex': 'Hex 必须由完整字节组成', 'error.base64': 'Base64 格式无效', 'error.binaryLimit': '二进制数据不能超过 16 MiB',
    'error.schemaEmpty': '.proto 定义不能为空', 'error.schemaLimit': '.proto 定义不能超过 2 MiB', 'error.schemaParse': '.proto 解析失败：{detail}',
    'error.messageRequired': '请选择消息类型', 'error.messageMissing': '未找到消息类型：{name}', 'field.message': '消息类型',
    'pane.schema': '.proto 定义',
    'action.encode': '转为 Binary', 'aria.json': 'Protobuf JSON 输入', 'action.decode': '转为 JSON',
    'pane.binary': '{format} 二进制', 'action.copied': '已复制', 'action.copy': '复制', 'aria.binary': 'Protobuf 二进制',
    'action.format': '格式化', 'action.history': '历史', 'history.jsonToBinary': 'JSON 转 Binary', 'history.binaryToJson': 'Binary 转 JSON', 'history.format': '格式化 Proto', 'history.wire': '解析 Wire', 'history.hexToBase64': 'Hex 转 Base64', 'history.base64ToHex': 'Base64 转 Hex', 'notice.formatted': '.proto 定义已格式化',
    'tab.json': 'JSON / Binary', 'tab.wire': 'Wire 解析', 'tab.convert': 'Hex / Base64',
    'pane.wireInput': 'Wire 数据', 'pane.wireOutput': 'Wire 字段', 'action.decodeWire': '解析', 'field.binaryFormat': '二进制格式',
    'action.hexToBase64': 'Hex 转 Base64', 'action.base64ToHex': 'Base64 转 Hex', 'notice.converted': '二进制格式已转换',
    'report.error': 'Protobuf 状态上报失败：{error}',
    'host.loading': '正在加载 Protobuf 工作台…'
  },
  'en-US': {
    'notice.encoded': 'JSON encoded as Protobuf', 'notice.decoded': 'Protobuf decoded as JSON',
    'notice.inspected': 'Wire field structure parsed', 'error.clipboard': 'Copy failed; check clipboard permission',
    'error.jsonParse': 'JSON parsing failed: {detail}', 'error.jsonObject': 'Message JSON must have an object at the top level', 'error.messageConvert': 'Message conversion failed: {detail}',
    'error.messageValidate': 'Message validation failed: {detail}', 'error.decode': 'Protobuf decoding failed: {detail}', 'error.wireTag': 'Wire data contains invalid tag 0',
    'error.hex': 'Hex must contain complete bytes', 'error.base64': 'Invalid Base64 format', 'error.binaryLimit': 'Binary data cannot exceed 16 MiB',
    'error.schemaEmpty': '.proto definition cannot be empty', 'error.schemaLimit': '.proto definition cannot exceed 2 MiB', 'error.schemaParse': '.proto parsing failed: {detail}',
    'error.messageRequired': 'Select a message type', 'error.messageMissing': 'Message type not found: {name}', 'field.message': 'Message type',
    'pane.schema': '.proto definition',
    'action.encode': 'To Binary', 'aria.json': 'Protobuf JSON input', 'action.decode': 'To JSON',
    'pane.binary': '{format} binary', 'action.copied': 'Copied', 'action.copy': 'Copy', 'aria.binary': 'Protobuf binary',
    'action.format': 'Format', 'action.history': 'History', 'history.jsonToBinary': 'JSON to Binary', 'history.binaryToJson': 'Binary to JSON', 'history.format': 'Format Proto', 'history.wire': 'Decode Wire', 'history.hexToBase64': 'Hex to Base64', 'history.base64ToHex': 'Base64 to Hex', 'notice.formatted': '.proto definition formatted',
    'tab.json': 'JSON / Binary', 'tab.wire': 'Wire Decoder', 'tab.convert': 'Hex / Base64',
    'pane.wireInput': 'Wire data', 'pane.wireOutput': 'Wire fields', 'action.decodeWire': 'Decode', 'field.binaryFormat': 'Binary format',
    'action.hexToBase64': 'Hex to Base64', 'action.base64ToHex': 'Base64 to Hex', 'notice.converted': 'Binary format converted',
    'report.error': 'Protobuf status reporting failed: {error}',
    'host.loading': 'Loading Protobuf workbench…'
  },
  'ja-JP': {
    'notice.encoded': 'JSON を Protobuf へエンコードしました', 'notice.decoded': 'Protobuf を JSON へデコードしました',
    'notice.inspected': 'Wire フィールド構造を解析しました', 'error.clipboard': 'コピーに失敗しました。クリップボード権限を確認してください',
    'error.jsonParse': 'JSON の解析に失敗しました：{detail}', 'error.jsonObject': 'メッセージ JSON のトップレベルはオブジェクトにしてください', 'error.messageConvert': 'メッセージ変換に失敗しました：{detail}',
    'error.messageValidate': 'メッセージ検証に失敗しました：{detail}', 'error.decode': 'Protobuf のデコードに失敗しました：{detail}', 'error.wireTag': 'Wire データに無効な tag 0 が含まれています',
    'error.hex': 'Hex は完全なバイトで構成してください', 'error.base64': 'Base64 形式が無効です', 'error.binaryLimit': 'バイナリデータは 16 MiB 以下にしてください',
    'error.schemaEmpty': '.proto 定義を空にはできません', 'error.schemaLimit': '.proto 定義は 2 MiB 以下にしてください', 'error.schemaParse': '.proto の解析に失敗しました：{detail}',
    'error.messageRequired': 'メッセージ型を選択してください', 'error.messageMissing': 'メッセージ型が見つかりません：{name}', 'field.message': 'メッセージ型',
    'pane.schema': '.proto 定義',
    'action.encode': 'Binary へ', 'aria.json': 'Protobuf JSON 入力', 'action.decode': 'JSON へ',
    'pane.binary': '{format} バイナリ', 'action.copied': 'コピー済み', 'action.copy': 'コピー', 'aria.binary': 'Protobuf バイナリ',
    'action.format': '整形', 'action.history': '履歴', 'history.jsonToBinary': 'JSON から Binary', 'history.binaryToJson': 'Binary から JSON', 'history.format': 'Proto を整形', 'history.wire': 'Wire を解析', 'history.hexToBase64': 'Hex から Base64', 'history.base64ToHex': 'Base64 から Hex', 'notice.formatted': '.proto 定義を整形しました',
    'tab.json': 'JSON / Binary', 'tab.wire': 'Wire 解析', 'tab.convert': 'Hex / Base64',
    'pane.wireInput': 'Wire データ', 'pane.wireOutput': 'Wire フィールド', 'action.decodeWire': '解析', 'field.binaryFormat': 'バイナリ形式',
    'action.hexToBase64': 'Hex から Base64', 'action.base64ToHex': 'Base64 から Hex', 'notice.converted': 'バイナリ形式を変換しました',
    'report.error': 'Protobuf 状態の報告に失敗しました：{error}',
    'host.loading': 'Protobuf ワークベンチを読み込み中…'
  }
})
