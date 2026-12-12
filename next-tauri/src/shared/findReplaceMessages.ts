import { defineMessages } from '../app/localizedMessages'

export const findReplaceMessages = defineMessages({
  'zh-CN': {
    find: '查找', previous: '上一处', next: '下一处', close: '关闭',
    matchCase: '区分大小写', wholeWord: '全词匹配', regex: '使用正则',
    replacePlaceholder: '替换为', replace: '替换', replaceAll: '替换全部',
    noMatches: '未找到匹配内容',
    wrappedStart: '已到最后一个匹配项，继续从第一处查找',
    wrappedEnd: '已到第一个匹配项，继续从最后一处查找',
    found: '共找到: {count}', replaced: '已替换: {count}'
  },
  'en-US': {
    find: 'Find', previous: 'Previous occurrence', next: 'Next occurrence', close: 'Close',
    matchCase: 'Match case', wholeWord: 'Whole word', regex: 'Use regex',
    replacePlaceholder: 'Replace with', replace: 'Replace', replaceAll: 'Replace all',
    noMatches: 'No matches found',
    wrappedStart: 'Reached the last match; continuing from the first',
    wrappedEnd: 'Reached the first match; continuing from the last',
    found: 'Found: {count}', replaced: 'Replaced: {count}'
  },
  'ja-JP': {
    find: '検索', previous: '前の一致', next: '次の一致', close: '閉じる',
    matchCase: '大文字と小文字を区別', wholeWord: '単語単位', regex: '正規表現を使用',
    replacePlaceholder: '置換文字列', replace: '置換', replaceAll: 'すべて置換',
    noMatches: '一致する内容がありません',
    wrappedStart: '最後の一致に達したため、最初から続けます',
    wrappedEnd: '最初の一致に達したため、最後から続けます',
    found: '合計: {count}', replaced: '置換済み: {count}'
  }
})
