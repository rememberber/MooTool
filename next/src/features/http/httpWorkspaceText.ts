import type { Language } from '@/shared/i18n/messages'

const zh = {
  environment: '环境', none: '不使用环境', manage: '配置环境', environmentName: '环境名称', baseUrl: '基准 URL', variables: '普通变量（每行 KEY=value）',
  variableHint: '请求中使用 {{baseUrl}}、{{KEY}}。凭据使用 {{secret:KEY}}；仅发送到此环境的基准 URL 所属站点，并停止自动重定向。',
  newEnvironment: '新建环境', credentials: '加密凭据（已保存值不回显）', secretName: '凭据名称', secretValue: '新凭据值', remove: '移除',
  deleteEnvironment: '删除环境及其凭据？正在使用该环境的模板请求将无法解析，已保存请求不会删除。',
  storageUnavailable: '系统安全存储不可用。请解锁系统钥匙串/密钥库后再保存 HTTP 请求和环境。不会降级为明文保存。',
  locked: '此项受系统密钥保护，当前无法读取。请恢复原系统密钥后再编辑。', legacy: '此旧请求可能包含明文数据。重新保存将加密请求及响应；旧备份和数据库残留需另外处理。',
  unfiled: '未分组', folder: '请求文件夹（留空为未分组）', privateMode: '私密请求（不记录历史）', historyHint: '历史仅显示方法、站点、响应状态和耗时，不自动保存路径、请求/响应正文、Header、Cookie 或参数。旧记录保留但隐藏内容，可明确清理。',
  openSaved: '打开已保存请求', unavailable: '无法打开原请求：保存的请求不存在或需要解锁系统密钥。',
  copyCurl: '复制 cURL', exportHint: '默认复制脱敏模板。若需完整 cURL，可明确选择复制当前编辑内容（不解析已保存凭据引用）。其可能包含敏感信息，请勿公开分享。',
  copyRedacted: '复制脱敏模板', copyFull: '复制当前请求原文', confirmFull: '当前编辑内容可能含令牌、Cookie、请求正文等敏感信息。确定写入系统剪贴板？',
  discard: '放弃草稿',
  discardDraft: '当前请求有未保存的修改。确定放弃草稿并切换？',
  redirectHint: '已停止自动重定向。请查看响应 Headers 中的 Location，确认目标后再发送新请求。',
  saveHint: '保存会使用系统密钥加密请求及当前响应。文件夹、请求名称和方法用于列表搜索，不应包含凭据。'
}
const en: typeof zh = {
  environment: 'Environment', none: 'No environment', manage: 'Manage environments', environmentName: 'Environment name', baseUrl: 'Base URL', variables: 'Non-secret variables (KEY=value, one per line)',
  variableHint: 'Use {{baseUrl}}, {{KEY}}, or {{secret:KEY}} in requests. Stored credentials are limited to the configured origin, without automatic redirects.',
  newEnvironment: 'New environment', credentials: 'Encrypted credentials (saved values are never shown)', secretName: 'Credential name', secretValue: 'New credential value', remove: 'Remove',
  deleteEnvironment: 'Delete this environment and its credentials? Referencing templates will no longer resolve; saved requests are not deleted.',
  storageUnavailable: 'OS secure storage is unavailable. Unlock an OS keychain before saving HTTP requests or environments. Data will not fall back to plaintext.',
  locked: 'Protected data cannot be opened. Restore the original OS key before editing.', legacy: 'This legacy request may contain plaintext. Re-save to encrypt its request and response; old backups and residual database pages need separate care.',
  unfiled: 'Unfiled', folder: 'Request folder (blank = unfiled)', privateMode: 'Private request (no history)', historyHint: 'History records only method, origin, status and duration, not path, bodies, headers, cookies or parameters. Existing history is retained, with sensitive content hidden, until explicitly cleared.',
  openSaved: 'Open saved request', unavailable: 'Original saved request is missing or locked.',
  copyCurl: 'Copy cURL', exportHint: 'Copy a redacted template by default. Explicitly choose current request text for a full cURL (stored credential references are never resolved). It may contain private data; do not share publicly.',
  copyRedacted: 'Copy redacted template', copyFull: 'Copy current request text', confirmFull: 'Current request text may include tokens, cookies or private payloads. Write it to the system clipboard?',
  discard: 'Discard draft',
  discardDraft: 'The current request has unsaved changes. Discard the draft and switch?',
  redirectHint: 'Redirect not followed automatically. Review Location in response headers before sending another request.',
  saveHint: 'The request and current response are encrypted with your OS key. Folder, request name and method remain searchable; do not include credentials in names.'
}
const ja: typeof zh = {
  environment: '環境', none: '環境なし', manage: '環境を管理', environmentName: '環境名', baseUrl: 'ベース URL', variables: '通常変数（1 行に KEY=value）',
  variableHint: '{{baseUrl}}、{{KEY}}、{{secret:KEY}} を使用できます。資格情報は指定したオリジンにのみ送信し、自動リダイレクトを行いません。',
  newEnvironment: '新しい環境', credentials: '暗号化された資格情報（保存値は表示しません）', secretName: '資格情報名', secretValue: '新しい値', remove: '削除',
  deleteEnvironment: 'この環境と資格情報を削除しますか？参照しているテンプレートは解決できなくなりますが、保存済みリクエストは削除しません。',
  storageUnavailable: 'OS の安全なストレージが利用できません。キーチェーンを解除してから保存してください。平文で保存することはありません。',
  locked: '保護されたデータを開けません。元の OS キーを復元してください。', legacy: '旧リクエストには平文が含まれる可能性があります。再保存すると暗号化しますが、旧バックアップや DB の残留データは別途対処してください。',
  unfiled: '未分類', folder: 'リクエストフォルダ（空欄は未分類）', privateMode: 'プライベートリクエスト（履歴なし）', historyHint: '履歴はメソッド、オリジン、ステータス、所要時間のみを記録します。本文、ヘッダー、Cookie、パラメーターやパスを保存しません。旧履歴は明示的に削除するまで非表示のまま保持します。',
  openSaved: '保存済みリクエストを開く', unavailable: '保存リクエストが存在しないかロックされています。',
  copyCurl: 'cURL をコピー', exportHint: '既定では伏字テンプレートをコピーします。現在のリクエスト原文を明示的に選べます（保存済み資格情報は展開しません）。個人情報を含む可能性があるため公開しないでください。',
  copyRedacted: '伏字テンプレートをコピー', copyFull: '現在のリクエスト原文をコピー', confirmFull: '現在の内容にトークン、Cookie、個人情報が含まれる可能性があります。クリップボードにコピーしますか？',
  discard: '下書きを破棄',
  discardDraft: '現在のリクエストに未保存の変更があります。破棄して切り替えますか？',
  redirectHint: 'リダイレクトは自動実行されません。応答ヘッダーの Location を確認してから再送信してください。',
  saveHint: 'OS のキーでリクエストと現在の応答を暗号化します。検索用の名前・フォルダ・メソッドに資格情報を入れないでください。'
}
export const httpWorkspaceText = (language: Language): typeof zh => language === 'en-US' ? en : language === 'ja-JP' ? ja : zh
