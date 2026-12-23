// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 yasaxiwind and contributors

/**
 * Steam achievement studio — Client half (manual actions, two library views).
 *
 * Two library views share the same Host read routes:
 *   - Gallery: full-width poster wall + right-hand achievement detail panel.
 *   - List:    the compact original row-based library beside the detail panel.
 * Manual writes (unlock/relock selected achievements, backup/restore) start
 * only from an explicit UI click and a confirmation dialog; each write uses
 * the Host's manually confirmed, one-time token flow. No agent tools or
 * automatic actions are registered.
 * Appearance preferences (view + artwork on/off + classic preset) live in
 * localStorage and are editable from the page's Settings popover. Artwork is
 * optional: with it off, no artwork requests are made and the original
 * image-free presentation is used throughout. No agent tools are registered.
 */
window.__ModuleLoader__.load({
  id: 'dsh-steam-achievement-studio',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useMemo, useRef, useState } = React

    const NS = 'dsh-steam-achievement-studio'
    const SLOT_ID = 'steam-achievements'
    const API = '/api/steam-achievements'
    const PREFS_KEY = 'dsh-steam-achievements:prefs:v1'
    const STEAM_COVER_BASE = 'https://shared.cloudflare.steamstatic.com/store_item_assets/steam/apps'

    const zh = {
      'nav.label': 'Steam 成就',
      'page.title': 'Steam 成就工坊',
      'page.subtitle': '手动操作 · 画廊/列表、图片与时间显示可在设置中切换 · 无 Agent 工具',
      'page.badge': 'P2 手动',
      'status.engine': '引擎',
      'status.engineLoading': '检查内置引擎…',
      'status.engineError': '内置引擎不可用',
      'status.connected': 'Steam 已连接',
      'status.connecting': '连接 Steam…',
      'status.disconnected': 'Steam 未连接',
      'status.retry': '重试',
      'status.refresh': '刷新',
      'settings.title': '设置',
      'settings.close': '关闭设置',
      'settings.view': '视图模式',
      'settings.viewDesc': '画廊是海报墙，列表保留紧凑的游戏行。',
      'settings.artwork': '显示游戏封面与成就图标',
      'settings.artworkDesc': '关闭后恢复无图界面，页面不会请求任何图片。',
      'settings.classic': '经典无图列表',
      'settings.reset': '恢复默认外观',
      'settings.persistNote': '外观设置仅保存在本机浏览器中。',
      'settings.timeTitle': '时间显示',
      'settings.timeDesc': '解锁时间、历史记录与备份时间在当前浏览器中的显示方式。',
      'settings.timeLocal': '本地时间',
      'settings.timeUtc': 'UTC 时间',
      'settings.statusTitle': '引擎与 Steam 状态',
      'settings.detect': '重新检测',
      'settings.steamStatus': 'Steam 连接',
      'settings.engineStatus': '引擎',
      'settings.localeNote': 'Steam 返回的名称与描述语言由 Steam 客户端语言决定；本页界面跟随 DSH 语言。',
      'settings.dataDir': '本地数据目录',
      'settings.dataUnknown': '尚未读取',
      'settings.dataDesc': '备份与操作历史保存在本机此目录，不通过网络上传。',
      'settings.riskTitle': '风险告知',
      'settings.riskBody': '手动修改 Steam 成就可能违反 Steam 订户协议或具体游戏规则，存在账号风险；本插件不保证账号安全，也不绕过受保护成就。还原只恢复备份中的成就解锁状态与可写统计值，不恢复历史解锁时间。',
      'settings.noAutomation': '不提供 Agent 工具、自动执行、定时器或后台重试。解锁、重新锁定、还原都必须由你本人在确认弹窗中手动确认。',
      'view.gallery': '画廊',
      'view.list': '列表',
      'library.title': '游戏库',
      'library.search': '按游戏名或 AppID 搜索…',
      'library.matching': '匹配 {shown} / {total}',
      'library.loading': '正在读取 Steam 游戏库…',
      'library.loadMore': '显示更多（还有 {n} 款）',
      'library.noMatches': '没有匹配“{q}”的游戏',
      'library.empty': 'Steam 没有返回任何已拥有的游戏',
      'library.choose': '从左侧选择一款游戏',
      'library.chooseHint': '选中后在这里查看它的成就列表、解锁时间与全服稀有度。',
      'library.errorTitle': 'Steam 暂时不可用',
      'library.errorHint': '请确认 Steam 客户端已经启动并登录，然后再重试。',
      'library.noAchievements': '这款游戏没有返回任何成就',
      'library.noAchievementsHint': '可能它没有成就系统，或尚未在 Steam 中开放成就数据。',
      'gallery.cardAria': '查看 {name} 的成就',
      'detail.loading': '正在读取成就…',
      'detail.filterAll': '全部',
      'detail.filterLocked': '未解锁',
      'detail.filterUnlocked': '已解锁',
      'detail.filterProtected': '受保护',
      'detail.filterRare': '稀有 (<10%)',
      'detail.search': '搜索成就名称或描述…',
      'detail.unlockedCount': '{unlocked} / {total} 已解锁',
      'detail.protectedCount': '{n} 项受保护',
      'detail.playtime': '已玩 {time}',
      'detail.unlockAt': '解锁于 {time}',
      'detail.locked': '尚未解锁',
      'detail.global': '全服 {percent}%',
      'detail.globalUnknown': '全服解锁率未知',
      'detail.protected': '受保护',
      'detail.protectedHint': '受保护的成就不允许客户端通过此工具修改。',
      'detail.noMatch': '没有符合当前筛选的成就',
      'detail.appId': 'AppID {id}',
      'detail.close': '关闭详情',
      'common.engineVersion': 'SamRewritten CLI v{version}',
      'common.noDescription': '（Steam 未提供描述）',
      'footer.note': '手动操作：解锁、锁定、还原仅在你在确认弹窗中确认后执行，写入前自动备份并回读校验；解锁全部/重新锁定全部位于危险操作区，需输入确认短语、核对实时清单后再确认，并按显式成就 ID 分批写入。本插件不提供 Agent 工具、自动执行或周期性任务。开启图片时，封面与图标来自 Steam 官方 CDN 并仅在本机缓存，可在设置中随时关闭。',
      'error.unknown': '请求失败，请检查 DSH Host 与 Steam 状态后重试。',
      'time.minutes': '{n} 分钟',
      'time.hours': '{h} 小时',
      'selection.count': '已选 {n} 项',
      'selection.clear': '清除选择',
      'selection.aria': '选择成就：{name}',
      'selection.protectedHint': '受保护成就不允许修改，无法选择。',
      'selection.protectedNote': '受保护成就不参与选择或修改',
      'selection.selectAll': '全选当前 ({n})',
      'selection.allSelected': '已全选当前结果',
      'danger.toggle': '危险操作',
      'danger.summary': '解锁全部 / 重新锁定全部',
      'danger.note': '会修改该游戏所有符合条件且非受保护的成就。必须输入确认短语并核对实时清单；受保护成就不会修改，也不会清除统计。',
      'danger.unlockAll': '解锁全部…',
      'danger.lockAll': '重新锁定全部…',
      'danger.unlockTitle': '危险操作：解锁全部成就',
      'danger.lockTitle': '危险操作：重新锁定全部成就',
      'danger.unlockExplain': '将解锁此游戏中所有尚未解锁且非受保护的成就。操作通过分批显式成就 ID 写入，不会调用引擎的全量解锁或重置命令。',
      'danger.lockExplain': '将重新锁定此游戏中所有当前已解锁且非受保护的成就。操作只按显式成就 ID 分批写入，不会清空游戏统计，也不会修改受保护或未解锁的成就。',
      'danger.phraseLabel': '请输入下面的确认短语以继续（区分大小写）',
      'danger.phrasePlaceholder': '输入 {phrase}',
      'danger.phraseMismatch': '短语需与上面完全一致（包括空格与大小写）。',
      'danger.check': '核对实时清单',
      'danger.checking': '正在读取实时成就状态并生成最终清单…',
      'danger.reviewNote': '尚未写入。下一步将显示刚从 Steam 读取的最终清单，届时还需再确认一次。',
      'danger.reviewWarning': '这是批量修改，会影响此游戏的大量成就。请在最终确认前仔细核对修改数量与跳过项。',
      'action.unlockSelected': '解锁所选',
      'action.lockSelected': '锁定所选',
      'action.reviewTitle': '请再次确认最终修改清单',
      'action.reviewChanged': '实时状态与刚才的选择不同，已更新为最终清单，请再次确认。',
      'action.reviewSummary': '将修改 {n} 项；跳过 {m} 项。',
      'action.reviewSkipped': '不会修改（跳过）的项目（{n}）',
      'action.reviewBackupNote': '确认后将先自动备份当前状态，再执行写入并回读校验。',
      'action.summarySkipped': '成功 {succeeded} 项，失败 {failed} 项，跳过 {skipped} 项',
      'action.unlockTitle': '确认解锁成就',
      'action.lockTitle': '确认重新锁定成就',
      'action.restoreTitle': '确认还原备份',
      'action.backupDoneTitle': '备份完成',
      'action.resultTitle': '操作结果',
      'action.errorTitle': '操作未完成',
      'action.confirmUnlock': '确认解锁 {n} 项',
      'action.confirmLock': '确认重新锁定 {n} 项',
      'action.confirmRestore': '确认还原',
      'action.cancel': '取消',
      'action.close': '关闭',
      'action.done': '完成',
      'action.applying': '正在备份并写入 Steam…',
      'action.restoring': '正在备份并还原…',
      'action.applyNote': '将先自动备份当前状态，再执行修改并重新读取核对。',
      'action.riskWarning': '修改 Steam 成就可能违反 Steam 订户协议或具体游戏规则，存在账号风险。受保护的成就不会被修改。',
      'action.restoreWarning': '还原只会恢复备份中的当前成就解锁状态与可写统计值，不会恢复历史解锁时间；还原前会自动再备份当前状态。',
      'action.itemsToChange': '将修改的成就（{n} 项）',
      'action.summary': '成功 {succeeded} 项，失败 {failed} 项',
      'action.readbackOk': '回读校验一致',
      'action.readbackMismatch': '回读校验发现差异，请查看逐项结果。',
      'action.preWriteBackup': '写前备份：{file}',
      'action.restoreDone': '已还原备份并重新读取成就状态。',
      'action.restoreFailed': '还原未完全成功，请查看消息并核对当前成就。',
      'action.restoreStats': '备份中的统计项更新 {n} 项。',
      'action.operationIncomplete': '操作未完全成功，请核对逐项结果。',
      'action.unexpectedChanges': '回读发现 {n} 项预期之外的成就变化。',
      'action.errorHint': '请关闭后刷新成就，确认实际状态。',
      'action.gameLine': '{name} · AppID {appId}',
      'action.backupFile': '备份文件：{file}',
      'action.restoredFrom': '还原来源',
      'action.currentState': '当前状态：{state}',
      'action.noDetails': '引擎没有返回逐项详情。',
      'backup.button': '备份',
      'backup.restoreButton': '还原备份',
      'backup.file': '文件',
      'backup.path': '位置',
      'backup.doneBody': '已将当前状态保存为本地备份。',
      'backup.reason.manual': '手动备份',
      'backup.reason.pre-unlock': '解锁前自动备份',
      'backup.reason.pre-lock': '锁定前自动备份',
      'backup.reason.pre-restore': '还原前自动备份',
      'backup.reason.imported': '导入的备份',
      'backup.importButton': '导入备份文件',
      'backup.exportButton': '导出',
      'backup.exported': '已导出备份：{file}',
      'backup.exporting': '正在导出 {file}…',
      'backup.importing': '正在导入…',
      'backup.imported': '已导入到本地备份列表：{file}（尚未还原到 Steam）',
      'backup.importHint': '仅接受本插件导出的单游戏 JSON 备份；导入只保存到本地备份列表，不会修改 Steam。',
      'backup.importTooLarge': '备份文件过大，无法导入。',
      'restore.title': '从备份还原',
      'restore.loading': '正在读取备份列表…',
      'restore.empty': '这个游戏还没有本地备份。可以先点击“备份”保存当前状态。',
      'restore.use': '还原此备份',
      'restore.close': '关闭',
      'history.button': '操作记录',
      'history.title': '操作记录',
      'history.loading': '正在读取操作记录…',
      'history.empty': '还没有操作记录。',
      'history.refresh': '刷新',
      'history.close': '关闭',
      'history.summary': '成功 {succeeded} · 失败 {failed} · 跳过 {skipped}',
      'history.action.unlock': '解锁',
      'history.action.lock': '重新锁定',
      'history.action.restore': '还原备份',
      'history.action.backup': '备份',
      'history.action.unlock-all': '解锁全部',
      'history.action.lock-all': '重新锁定全部',
      'history.action.import-backup': '导入备份',
      'history.readbackOk': '回读一致',
      'history.readbackMismatch': '回读不一致',
      'history.requested': '请求 {n} 项',
      'history.readback': '回读校验',
      'history.engine': '引擎',
      'history.results': '逐项结果',
      'history.message': '消息',
      'history.backup': '关联备份',
      'history.restoredFrom': '还原来源',
      'legal.open': '关于与开源许可',
      'legal.title': '关于与开源许可',
      'legal.tabsLabel': '许可文档',
      'legal.tabSummary': '摘要',
      'legal.tabGpl': 'GPL-3.0-only',
      'legal.tabThirdParty': '第三方许可',
      'legal.loading': '正在读取许可与开源信息…',
      'legal.errorTitle': '无法读取许可与开源信息',
      'legal.errorBody': '请确认插件安装完整后重试；此对话框只读取本地许可文件，不会修改任何 Steam 数据。',
      'legal.retry': '重试',
      'legal.close': '关闭',
      'legal.versionLabel': '版本',
      'legal.licenseLabel': '许可证',
      'legal.copyrightLabel': '版权',
      'legal.repositoryLabel': '源码仓库',
      'legal.tagLabel': '源码标签',
      'legal.engineLabel': '内置引擎',
      'legal.engineSourceLabel': '引擎源码',
      'legal.summaryNote': '以下为本软件的法律声明与第三方组件许可说明。',
      'legal.gplNote': '完整许可证文本如下，也可在安装包的 LICENSE 文件查看。',
      'legal.thirdPartyNote': '以下为随附第三方组件的许可与声明。',
      'legal.emptyDocument': '此文档暂无可显示的内容。',
      'outcome.success': '成功',
      'outcome.failed': '失败',
      'outcome.skipped': '跳过',
      'reason.protected': '受保护',
      'reason.already-unlocked': '已解锁',
      'reason.already-locked': '未解锁',
      'reason.not-found': '未找到该成就',
      'reason.readback-mismatch': '回读不一致',
      'reason.engine-failed': 'Steam 引擎报告失败',
      'reason.readback-failed': '写后回读失败',
      'reason.engine-error': '引擎调用失败',
      'reason.not-executed': '前序批次失败，未执行',
      'state.unlocked': '已解锁',
      'state.locked': '未解锁',
    }

    const en = {
      'nav.label': 'Steam achievements',
      'page.title': 'Steam achievement studio',
      'page.subtitle': 'Manual actions · gallery/list, artwork and time display in Settings · no agent tools',
      'page.badge': 'P2 manual',
      'status.engine': 'Engine',
      'status.engineLoading': 'Checking bundled engine…',
      'status.engineError': 'Bundled engine unavailable',
      'status.connected': 'Steam connected',
      'status.connecting': 'Connecting to Steam…',
      'status.disconnected': 'Steam not connected',
      'status.retry': 'Retry',
      'status.refresh': 'Refresh',
      'settings.title': 'Settings',
      'settings.close': 'Close settings',
      'settings.view': 'Library view',
      'settings.viewDesc': 'Gallery is a poster wall; List keeps the compact library rows.',
      'settings.artwork': 'Show game covers and achievement icons',
      'settings.artworkDesc': 'Off restores the image-free appearance and makes no image requests.',
      'settings.classic': 'Classic list (no images)',
      'settings.reset': 'Reset appearance',
      'settings.persistNote': 'Appearance settings are stored only in this browser.',
      'settings.timeTitle': 'Time display',
      'settings.timeDesc': 'How unlock times, history and backup times are shown in this browser.',
      'settings.timeLocal': 'Local time',
      'settings.timeUtc': 'UTC time',
      'settings.statusTitle': 'Engine and Steam status',
      'settings.detect': 'Check again',
      'settings.steamStatus': 'Steam connection',
      'settings.engineStatus': 'Engine',
      'settings.localeNote': 'Names and descriptions returned by Steam follow the Steam client language; this page UI follows the DSH locale.',
      'settings.dataDir': 'Local data directory',
      'settings.dataUnknown': 'Not loaded yet',
      'settings.dataDesc': 'Backups and operation history stay on this machine in this directory and are not uploaded.',
      'settings.riskTitle': 'Risk notice',
      'settings.riskBody': 'Manually changing Steam achievements may violate the Steam Subscriber Agreement or individual game rules and carries account risk. This plugin does not guarantee account safety and does not bypass protected achievements. Restore recovers backed-up achievement states and writable stat values, not historical unlock times.',
      'settings.noAutomation': 'No agent tools, automatic execution, timers or background retries are provided. Unlock, relock and restore all require your explicit confirmation in a dialog.',
      'view.gallery': 'Gallery',
      'view.list': 'List',
      'library.title': 'Library',
      'library.search': 'Search by game name or AppID…',
      'library.matching': '{shown} of {total} shown',
      'library.loading': 'Reading your Steam library…',
      'library.loadMore': 'Show more ({n} remaining)',
      'library.noMatches': 'No games match “{q}”',
      'library.empty': 'Steam returned no owned games',
      'library.choose': 'Choose a game from the library',
      'library.chooseHint': 'Its achievements, unlock times and global rarity will appear here.',
      'library.errorTitle': 'Steam is unavailable right now',
      'library.errorHint': 'Make sure the Steam client is running and signed in, then retry.',
      'library.noAchievements': 'No achievements returned for this game',
      'library.noAchievementsHint': 'It may not have achievements, or Steam has not exposed its achievement data yet.',
      'gallery.cardAria': 'View achievements for {name}',
      'detail.loading': 'Loading achievements…',
      'detail.filterAll': 'All',
      'detail.filterLocked': 'Locked',
      'detail.filterUnlocked': 'Unlocked',
      'detail.filterProtected': 'Protected',
      'detail.filterRare': 'Rare (<10%)',
      'detail.search': 'Search achievement names or descriptions…',
      'detail.unlockedCount': '{unlocked} / {total} unlocked',
      'detail.protectedCount': '{n} protected',
      'detail.playtime': '{time} played',
      'detail.unlockAt': 'Unlocked {time}',
      'detail.locked': 'Not unlocked',
      'detail.global': '{percent}% of players',
      'detail.globalUnknown': 'Global rarity unavailable',
      'detail.protected': 'Protected',
      'detail.protectedHint': 'Protected achievements cannot be modified by this tool through the Steam client.',
      'detail.noMatch': 'No achievements match the current filters',
      'detail.appId': 'AppID {id}',
      'detail.close': 'Close details',
      'common.engineVersion': 'SamRewritten CLI v{version}',
      'common.noDescription': '(No description supplied by Steam)',
      'footer.note': 'Manual actions: unlock, relock and restore run only after you confirm them in a dialog, with an automatic pre-write backup and read-back verification. Unlock all / relock all live in the danger zone, require a typed confirmation phrase and a review of the live list, and run in batches of explicit achievement IDs. No agent tools, automatic execution or periodic tasks are provided. With artwork enabled, covers and icons come from official Steam CDNs and are cached locally only; turn it off anytime in Settings.',
      'error.unknown': 'Request failed. Check the DSH Host and Steam connection, then retry.',
      'time.minutes': '{n} min',
      'time.hours': '{h} h',
      'selection.count': '{n} selected',
      'selection.clear': 'Clear selection',
      'selection.aria': 'Select achievement: {name}',
      'selection.protectedHint': 'Protected achievements cannot be modified or selected.',
      'selection.protectedNote': 'Protected achievements are excluded from selection and changes',
      'selection.selectAll': 'Select current ({n})',
      'selection.allSelected': 'All current results selected',
      'danger.toggle': 'Danger zone',
      'danger.summary': 'Unlock all / Relock all',
      'danger.note': 'These actions change every eligible non-protected achievement for this game. You must type a confirmation phrase and review the live list. Protected achievements are not changed, and stats are not cleared.',
      'danger.unlockAll': 'Unlock all…',
      'danger.lockAll': 'Relock all…',
      'danger.unlockTitle': 'Danger zone: unlock all achievements',
      'danger.lockTitle': 'Danger zone: relock all achievements',
      'danger.unlockExplain': 'This unlocks every locked, non-protected achievement in this game using batches of explicit achievement IDs; it never calls the engine all-unlock or reset commands.',
      'danger.lockExplain': 'This relocks every currently unlocked, non-protected achievement in this game using batches of explicit achievement IDs. It does not clear game stats or modify protected or locked achievements.',
      'danger.phraseLabel': 'Type the phrase below to continue (case-sensitive)',
      'danger.phrasePlaceholder': 'Type {phrase}',
      'danger.phraseMismatch': 'The phrase must match exactly, including spaces and letter case.',
      'danger.check': 'Check live list',
      'danger.checking': 'Reading live achievements and preparing the final list…',
      'danger.reviewNote': 'Nothing has been written yet. The next step shows the final list just read from Steam and asks for one more confirmation.',
      'danger.reviewWarning': 'This is a bulk change affecting many achievements in this game. Review the change count and skipped items carefully before the final confirmation.',
      'action.unlockSelected': 'Unlock selected',
      'action.lockSelected': 'Lock selected',
      'action.reviewTitle': 'Confirm the final change list again',
      'action.reviewChanged': 'The live state differs from your earlier selection. The final list below has been updated; please confirm again.',
      'action.reviewSummary': '{n} item(s) will change; {m} skipped.',
      'action.reviewSkipped': 'Items that will not change (skipped, {n})',
      'action.reviewBackupNote': 'After confirmation, the current state is backed up first, then the changes are applied and verified by read-back.',
      'action.summarySkipped': '{succeeded} succeeded, {failed} failed, {skipped} skipped',
      'action.unlockTitle': 'Confirm achievement unlock',
      'action.lockTitle': 'Confirm achievement relock',
      'action.restoreTitle': 'Confirm backup restore',
      'action.backupDoneTitle': 'Backup complete',
      'action.resultTitle': 'Operation result',
      'action.errorTitle': 'Operation not completed',
      'action.confirmUnlock': 'Unlock {n} achievement(s)',
      'action.confirmLock': 'Relock {n} achievement(s)',
      'action.confirmRestore': 'Restore backup',
      'action.cancel': 'Cancel',
      'action.close': 'Close',
      'action.done': 'Done',
      'action.applying': 'Backing up, then writing to Steam…',
      'action.restoring': 'Backing up, then restoring…',
      'action.applyNote': 'The current state is backed up first, then changed and read back for verification.',
      'action.riskWarning': 'Changing Steam achievements may violate the Steam Subscriber Agreement or individual game rules and carries account risk. Protected achievements will not be changed.',
      'action.restoreWarning': 'Restoring recovers the backed-up achievement states and writable stat values; it does not restore historical unlock times. The current state is backed up first.',
      'action.itemsToChange': 'Achievements to change ({n})',
      'action.summary': '{succeeded} succeeded, {failed} failed',
      'action.readbackOk': 'Read-back verified',
      'action.readbackMismatch': 'Read-back found differences; review the item results.',
      'action.preWriteBackup': 'Pre-write backup: {file}',
      'action.restoreDone': 'Backup restored and achievements were read back.',
      'action.restoreFailed': 'The restore did not fully succeed. Review the message and verify the current achievements.',
      'action.restoreStats': '{n} stat value(s) from the backup were applied.',
      'action.operationIncomplete': 'The operation did not fully succeed; review the item results.',
      'action.unexpectedChanges': 'Read-back found {n} unexpected achievement change(s).',
      'action.errorHint': 'Close and refresh achievements to check the actual state.',
      'action.gameLine': '{name} · AppID {appId}',
      'action.backupFile': 'Backup file: {file}',
      'action.restoredFrom': 'Restore source',
      'action.currentState': 'Current state: {state}',
      'action.noDetails': 'No per-item details were returned by the engine.',
      'backup.button': 'Back up',
      'backup.restoreButton': 'Restore backup',
      'backup.file': 'File',
      'backup.path': 'Location',
      'backup.doneBody': 'The current state was saved as a local backup.',
      'backup.reason.manual': 'Manual backup',
      'backup.reason.pre-unlock': 'Automatic pre-unlock backup',
      'backup.reason.pre-lock': 'Automatic pre-lock backup',
      'backup.reason.pre-restore': 'Automatic pre-restore backup',
      'backup.reason.imported': 'Imported backup',
      'backup.importButton': 'Import backup file',
      'backup.exportButton': 'Export',
      'backup.exported': 'Backup exported: {file}',
      'backup.exporting': 'Exporting {file}…',
      'backup.importing': 'Importing…',
      'backup.imported': 'Imported to local backups: {file} (not restored to Steam yet)',
      'backup.importHint': 'Only single-game JSON backups exported by this plugin are accepted. Importing saves a local backup only; Steam is not changed.',
      'backup.importTooLarge': 'The backup file is too large to import.',
      'restore.title': 'Restore from backup',
      'restore.loading': 'Loading backups…',
      'restore.empty': 'No local backups yet. Use Back up first to save the current state.',
      'restore.use': 'Restore this backup',
      'restore.close': 'Close',
      'history.button': 'History',
      'history.title': 'Operation history',
      'history.loading': 'Loading operation history…',
      'history.empty': 'No operations recorded yet.',
      'history.refresh': 'Refresh',
      'history.close': 'Close',
      'history.summary': '{succeeded} succeeded · {failed} failed · {skipped} skipped',
      'history.action.unlock': 'Unlock',
      'history.action.lock': 'Relock',
      'history.action.restore': 'Restore backup',
      'history.action.backup': 'Backup',
      'history.action.unlock-all': 'Unlock all',
      'history.action.lock-all': 'Relock all',
      'history.action.import-backup': 'Import backup',
      'history.readbackOk': 'Read-back matched',
      'history.readbackMismatch': 'Read-back mismatch',
      'history.requested': '{n} requested',
      'history.readback': 'Read-back check',
      'history.engine': 'Engine',
      'history.results': 'Item results',
      'history.message': 'Message',
      'history.backup': 'Backup file',
      'history.restoredFrom': 'Restore source',
      'legal.open': 'About & licenses',
      'legal.title': 'About & licenses',
      'legal.tabsLabel': 'License documents',
      'legal.tabSummary': 'Summary',
      'legal.tabGpl': 'GPL-3.0-only',
      'legal.tabThirdParty': 'Third-party notices',
      'legal.loading': 'Loading license and open-source information…',
      'legal.errorTitle': 'Could not load license and open-source information',
      'legal.errorBody': 'Check that the plugin is installed completely and retry. This dialog only reads local license files and never changes Steam data.',
      'legal.retry': 'Retry',
      'legal.close': 'Close',
      'legal.versionLabel': 'Version',
      'legal.licenseLabel': 'License',
      'legal.copyrightLabel': 'Copyright',
      'legal.repositoryLabel': 'Source repository',
      'legal.tagLabel': 'Source tag',
      'legal.engineLabel': 'Bundled engine',
      'legal.engineSourceLabel': 'Engine source',
      'legal.summaryNote': 'Legal notices for this software and the licenses of its third-party components.',
      'legal.gplNote': 'The full license text follows. It is also included as LICENSE in the installation package.',
      'legal.thirdPartyNote': 'Licenses and notices for the bundled third-party components follow.',
      'legal.emptyDocument': 'This document has no content to display.',
      'outcome.success': 'Succeeded',
      'outcome.failed': 'Failed',
      'outcome.skipped': 'Skipped',
      'reason.protected': 'Protected',
      'reason.already-unlocked': 'Already unlocked',
      'reason.already-locked': 'Already locked',
      'reason.not-found': 'Achievement not found',
      'reason.readback-mismatch': 'Read-back mismatch',
      'reason.engine-failed': 'Steam engine reported failure',
      'reason.readback-failed': 'Post-write read-back failed',
      'reason.engine-error': 'Engine call failed',
      'reason.not-executed': 'Not executed after an earlier batch failed',
      'state.unlocked': 'Unlocked',
      'state.locked': 'Locked',
    }

    const CSS = `
.sas-root{box-sizing:border-box;height:100%;min-height:0;display:flex;flex-direction:column;gap:14px;padding:calc(var(--dsh-frame-top-clearance,16px) + 16px) 24px 18px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-family:inherit;overflow:hidden}
.sas-root *{box-sizing:border-box}
.sas-header{position:relative;z-index:10;display:flex;align-items:flex-start;justify-content:space-between;gap:16px;flex:none}
.sas-title{margin:0;font-size:22px;line-height:1.25;font-weight:650;letter-spacing:.01em}
.sas-subtitle{margin:5px 0 0;font-size:12.5px;line-height:1.5;color:var(--dsw-alias-label-secondary)}
.sas-header-right{display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:flex-end}
.sas-pill{display:inline-flex;align-items:center;gap:6px;min-height:24px;padding:3px 10px;border-radius:999px;border:1px solid var(--dsw-alias-border-l1);font-size:11.5px;line-height:1.3;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-1);white-space:nowrap}
.sas-pill.accent{color:var(--dsw-alias-brand-primary);border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 45%,var(--dsw-alias-border-l1))}
.sas-pill.ok{color:var(--dsw-alias-state-success-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 40%,var(--dsw-alias-border-l1))}
.sas-pill.warn{color:var(--dsw-alias-state-warn-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 42%,var(--dsw-alias-border-l1))}
.sas-pill.err{color:var(--dsw-alias-state-error-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 42%,var(--dsw-alias-border-l1))}
.sas-dot{width:6px;height:6px;border-radius:50%;background:currentColor;flex:none}
.sas-body{flex:1;min-height:0;display:grid;grid-template-columns:minmax(280px,340px) minmax(0,1fr);gap:16px}
.sas-body.gallery{grid-template-columns:minmax(0,1fr)}
.sas-body.gallery.with-detail{grid-template-columns:minmax(0,1fr) minmax(360px,430px)}
.sas-card{border:1px solid var(--dsw-alias-border-l1);border-radius:14px;background:var(--dsw-alias-bg-layer-1);min-height:0;min-width:0;display:flex;flex-direction:column;overflow:hidden}
.sas-card-head{flex:none;padding:14px 14px 10px;display:flex;flex-direction:column;gap:10px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.sas-card-title{margin:0;font-size:14px;line-height:1.35;font-weight:600}
.sas-row{display:flex;align-items:center;gap:8px;min-width:0}
.sas-row.wrap{flex-wrap:wrap}
.sas-grow{flex:1;min-width:0}
.sas-input{width:100%;min-width:0;height:32px;padding:0 11px;border-radius:8px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:12.5px;outline:none}
.sas-input::placeholder{color:var(--dsw-alias-label-secondary);opacity:.85}
.sas-input:focus{border-color:var(--dsw-alias-brand-primary)}
.sas-btn{appearance:none;display:inline-flex;align-items:center;justify-content:center;gap:6px;height:30px;padding:0 11px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;font-weight:500;line-height:1;cursor:pointer;white-space:nowrap}
.sas-btn:hover:not(:disabled){border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary)}
.sas-btn:focus-visible,.sas-chip:focus-visible,.sas-game:focus-visible,.sas-poster-card:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.sas-btn:disabled{opacity:.5;cursor:default}
.sas-btn.primary{color:var(--dsw-alias-brand-primary);border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 55%,var(--dsw-alias-border-l2))}
.sas-icon-btn{appearance:none;display:inline-flex;align-items:center;justify-content:center;flex:none;width:26px;height:26px;border-radius:7px;border:1px solid transparent;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;padding:0}
.sas-icon-btn:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-border-l1)}
.sas-icon-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.sas-seg{display:inline-flex;align-items:center;gap:2px;padding:2px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-base);flex:none}
.sas-seg-btn{appearance:none;display:inline-flex;align-items:center;gap:5px;height:24px;padding:0 8px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:11.5px;line-height:1;cursor:pointer;white-space:nowrap}
.sas-seg-btn:hover{color:var(--dsw-alias-label-primary)}
.sas-seg-btn.active{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-brand-primary);font-weight:600}
.sas-seg-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.sas-hint{font-size:11.5px;line-height:1.5;color:var(--dsw-alias-label-secondary)}
.sas-counts{display:flex;justify-content:space-between;gap:10px;font-size:11.5px;color:var(--dsw-alias-label-secondary);line-height:1.4}
.sas-list{flex:1;min-height:0;overflow:auto;padding:8px;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-border-l2) transparent}
.sas-game{appearance:none;width:100%;display:flex;align-items:flex-start;gap:10px;border:1px solid transparent;border-radius:10px;padding:9px 10px;margin:0 0 3px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;text-align:left;cursor:pointer}
.sas-game:hover{background:var(--dsw-alias-bg-layer-2)}
.sas-game.active{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 12%,var(--dsw-alias-bg-layer-1));border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 50%,var(--dsw-alias-border-l1))}
.sas-game-mark{flex:none;width:30px;height:30px;border-radius:8px;border:1px solid var(--dsw-alias-border-l1);display:flex;align-items:center;justify-content:center;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2);font-size:12px;font-weight:650;line-height:1}
.sas-game.active .sas-game-mark{color:var(--dsw-alias-brand-primary);border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 45%,var(--dsw-alias-border-l1))}
.sas-game-mark.art-thumb{display:block;position:relative;overflow:hidden;width:40px;height:56px;padding:0;border-radius:7px;font-size:12px}
.sas-game-mark.art-thumb .sas-art-fallback{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;width:100%;height:100%;font-weight:650;color:var(--dsw-alias-label-secondary)}
.sas-game-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:5px}
.sas-game-name{font-size:13px;font-weight:550;line-height:1.35;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%}
.sas-game-meta{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11.5px;line-height:1.35;color:var(--dsw-alias-label-secondary)}
.sas-game-meta span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.sas-gallery-scroll{flex:1;min-height:0;overflow:auto;padding:14px 16px 18px;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-border-l2) transparent}
.sas-poster-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:16px 14px;align-content:start}
.sas-poster-card{appearance:none;display:flex;flex-direction:column;gap:6px;min-width:0;padding:0;border:0;border-radius:12px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;text-align:left;cursor:pointer}
.sas-poster-art{display:block;position:relative;width:100%;aspect-ratio:2/3;border-radius:10px;overflow:hidden;border:1px solid var(--dsw-alias-border-l1);background:linear-gradient(160deg,color-mix(in srgb,var(--dsw-alias-brand-primary) 26%,var(--dsw-alias-bg-layer-2)),var(--dsw-alias-bg-layer-2) 68%);transition:border-color .15s ease,transform .15s ease}
.sas-poster-card:hover .sas-poster-art{border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 55%,var(--dsw-alias-border-l2));transform:translateY(-1px)}
.sas-poster-card.active .sas-poster-art{border-color:var(--dsw-alias-brand-primary);box-shadow:0 0 0 1px var(--dsw-alias-brand-primary)}
.sas-poster-art .sas-art-fallback{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;width:100%;height:100%;font-size:clamp(20px,2.2vw,32px);font-weight:650;letter-spacing:.04em;color:var(--dsw-alias-label-secondary);opacity:.9}
.sas-art-img{position:absolute;inset:0;display:block;width:100%;height:100%;object-fit:cover}
.sas-poster-name{display:block;min-width:0;padding:0 2px;font-size:12.5px;line-height:1.35;font-weight:550;color:var(--dsw-alias-label-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sas-poster-card.active .sas-poster-name{color:var(--dsw-alias-brand-primary)}
.sas-poster-meta{display:block;min-width:0;padding:0 2px;font-size:11px;line-height:1.35;color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sas-load-more{display:flex;margin:16px auto 4px}
.sas-state{flex:1;min-height:0;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:9px;padding:32px 24px}
.sas-state-mark{width:42px;height:42px;border-radius:50%;display:flex;align-items:center;justify-content:center;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);border:1px solid var(--dsw-alias-border-l1)}
.sas-state-mark.error{color:var(--dsw-alias-state-error-primary)}
.sas-state-title{font-size:14px;line-height:1.4;font-weight:600;margin:0;color:var(--dsw-alias-label-primary)}
.sas-state-text{font-size:12.5px;line-height:1.6;color:var(--dsw-alias-label-secondary);margin:0;max-width:420px;overflow-wrap:anywhere}
.sas-state-note{font-size:11.5px;line-height:1.55;color:var(--dsw-alias-label-secondary);margin:0;max-width:460px;overflow-wrap:anywhere}
.sas-detail-head{flex:none;padding:16px 18px 12px;border-bottom:1px solid var(--dsw-alias-border-l1);display:flex;flex-direction:column;gap:11px}
.sas-detail-title-row{display:flex;align-items:flex-start;gap:10px;min-width:0}
.sas-detail-title{margin:0;font-size:18px;line-height:1.3;font-weight:650;overflow-wrap:anywhere}
.sas-detail-sub{display:flex;align-items:center;gap:9px;flex-wrap:wrap;font-size:12px;color:var(--dsw-alias-label-secondary);line-height:1.4;margin-top:5px}
.sas-detail-progress{display:flex;align-items:center;gap:10px}
.sas-progress{height:4px;width:100%;border-radius:999px;background:var(--dsw-alias-bg-base);overflow:hidden;flex:1;min-width:50px}
.sas-progress>i{display:block;height:100%;border-radius:inherit;background:var(--dsw-alias-brand-primary)}
.sas-detail-tools{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.sas-detail-tools .sas-input{flex:1;min-width:180px;width:auto;height:30px}
.sas-chip{appearance:none;display:inline-flex;align-items:center;gap:5px;height:27px;padding:0 10px;border-radius:999px;border:1px solid var(--dsw-alias-border-l1);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:1;cursor:pointer;white-space:nowrap}
.sas-chip:hover{border-color:var(--dsw-alias-border-l2);color:var(--dsw-alias-label-primary)}
.sas-chip.active{color:var(--dsw-alias-brand-primary);border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 50%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-brand-primary) 10%,transparent)}
.sas-chip-n{opacity:.75;font-variant-numeric:tabular-nums}
.sas-ach-list{flex:1;min-height:0;overflow:auto;padding:10px 14px 16px;display:flex;flex-direction:column;gap:7px;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-border-l2) transparent}
.sas-ach{display:flex;align-items:flex-start;gap:11px;padding:10px 11px;border-radius:10px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-base)}
.sas-ach.locked{background:transparent}
.sas-ach-icon{position:relative;overflow:hidden;flex:none;width:36px;height:36px;border-radius:8px;border:1px solid var(--dsw-alias-border-l1);display:flex;align-items:center;justify-content:center;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2)}
.sas-ach.unlocked .sas-ach-icon{color:var(--dsw-alias-state-success-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 42%,var(--dsw-alias-border-l1))}
.sas-ach-img{position:absolute;inset:0;display:block;width:100%;height:100%;object-fit:cover}
.sas-ach-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px}
.sas-ach-top{display:flex;align-items:flex-start;justify-content:space-between;gap:10px}
.sas-ach-name{font-size:13px;line-height:1.4;font-weight:600;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}
.sas-ach.locked .sas-ach-name{color:var(--dsw-alias-label-secondary);font-weight:550}
.sas-ach-desc{margin:0;font-size:12px;line-height:1.55;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.sas-ach-meta{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:11.5px;line-height:1.4;color:var(--dsw-alias-label-secondary)}
.sas-tag{display:inline-flex;align-items:center;gap:4px;padding:1px 7px;border-radius:5px;font-size:11px;line-height:1.5;border:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-secondary);white-space:nowrap}
.sas-tag.warn{color:var(--dsw-alias-state-warn-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 40%,var(--dsw-alias-border-l1))}
.sas-tag.ok{color:var(--dsw-alias-state-success-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 38%,var(--dsw-alias-border-l1))}
.sas-footer{flex:none;display:flex;justify-content:space-between;align-items:flex-start;gap:12px;font-size:11.5px;line-height:1.55;color:var(--dsw-alias-label-secondary);padding:0 2px}
.sas-footer-note{max-width:1100px}
.sas-loading{display:inline-flex;align-items:center;gap:8px}
.sas-spinner{width:13px;height:13px;border-radius:50%;border:2px solid var(--dsw-alias-border-l2);border-top-color:var(--dsw-alias-brand-primary);animation:sas-spin .8s linear infinite;flex:none}
@keyframes sas-spin{to{transform:rotate(360deg)}}
.sas-settings-wrap{position:relative;flex:none}
.sas-settings-pop{position:absolute;right:0;top:calc(100% + 8px);z-index:40;width:336px;max-width:calc(100vw - 36px);background:var(--dsw-alias-bg-overlay);border:1px solid var(--dsw-alias-border-l2);border-radius:12px;padding:14px;display:flex;flex-direction:column;gap:12px;box-shadow:0 12px 30px color-mix(in srgb,var(--dsw-alias-bg-base) 62%,transparent)}
.sas-settings-head{display:flex;align-items:center;justify-content:space-between;gap:10px}
.sas-settings-title{margin:0;font-size:14px;line-height:1.35;font-weight:650}
.sas-setting-block{display:flex;flex-direction:column;gap:7px}
.sas-setting-row{display:flex;align-items:center;justify-content:space-between;gap:12px;border-top:1px solid var(--dsw-alias-border-l1);padding-top:12px}
.sas-setting-label{font-size:12.5px;line-height:1.4;font-weight:550;color:var(--dsw-alias-label-primary)}
.sas-setting-desc{margin:4px 0 0;font-size:11.5px;line-height:1.55;color:var(--dsw-alias-label-secondary)}
.sas-settings-actions{display:flex;gap:8px;flex-wrap:wrap;border-top:1px solid var(--dsw-alias-border-l1);padding-top:12px}
.sas-switch{position:relative;display:inline-flex;flex:none;cursor:pointer}
.sas-switch input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer}
.sas-switch-ui{display:block;position:relative;width:34px;height:20px;border-radius:999px;background:var(--dsw-alias-border-l2);transition:background .15s ease}
.sas-switch-ui::after{content:'';position:absolute;left:2px;top:2px;width:16px;height:16px;border-radius:50%;background:var(--dsw-alias-bg-base);transition:transform .15s ease}
.sas-switch input:checked+.sas-switch-ui{background:var(--dsw-alias-brand-primary)}
.sas-switch input:checked+.sas-switch-ui::after{transform:translateX(14px)}
.sas-switch input:focus-visible+.sas-switch-ui{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.sas-btn.small{height:28px;padding:0 9px;font-size:11.5px}
.sas-check{width:15px;height:15px;margin:2px 0 0;flex:none;accent-color:var(--dsw-alias-brand-primary);cursor:pointer}
.sas-check:disabled{opacity:.45;cursor:default}
.sas-detail-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.sas-write-bar{flex:none;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:10px 14px;border-top:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1)}
.sas-write-info{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12px;color:var(--dsw-alias-label-secondary)}
.sas-write-count{color:var(--dsw-alias-label-primary);font-weight:550}
.sas-write-note{font-size:11px;color:var(--dsw-alias-label-secondary);opacity:.9}
.sas-write-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.sas-link-btn{appearance:none;border:0;background:transparent;color:var(--dsw-alias-brand-primary);font:inherit;font-size:11.5px;padding:0 2px;cursor:pointer}
.sas-link-btn:hover{text-decoration:underline}
.sas-link-btn:disabled{opacity:.5;cursor:default;text-decoration:none}
.sas-link-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.sas-tag.err{color:var(--dsw-alias-state-error-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 38%,var(--dsw-alias-border-l1))}
.sas-tag.skip{color:var(--dsw-alias-label-secondary);border-color:var(--dsw-alias-border-l2)}
.sas-modal-backdrop{position:fixed;inset:0;z-index:100;display:flex;align-items:center;justify-content:center;padding:24px;background:color-mix(in srgb,var(--dsw-alias-bg-base) 76%,transparent)}
.sas-modal{width:min(540px,100%);max-height:86vh;display:flex;flex-direction:column;min-height:0;background:var(--dsw-alias-bg-overlay);border:1px solid var(--dsw-alias-border-l2);border-radius:14px;box-shadow:0 18px 50px color-mix(in srgb,var(--dsw-alias-bg-base) 70%,transparent);overflow:hidden;color:var(--dsw-alias-label-primary)}
.sas-modal.wide{width:min(780px,100%)}
.sas-modal-head{flex:none;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:14px 16px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.sas-modal-title{margin:0;font-size:15px;line-height:1.4;font-weight:650}
.sas-modal-body{flex:1;min-height:0;overflow:auto;padding:14px 16px;display:flex;flex-direction:column;gap:11px;font-size:12.5px;line-height:1.55}
.sas-modal-text{margin:0;font-size:12.5px;line-height:1.6;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}
.sas-modal-note{margin:0;font-size:11.5px;line-height:1.55;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.sas-modal-warning{margin:0;padding:9px 10px;border-radius:9px;border:1px solid color-mix(in srgb,var(--dsw-alias-state-warn-primary) 38%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 9%,transparent);color:var(--dsw-alias-label-primary);font-size:12px;line-height:1.6}
.sas-modal-section-label{margin:0;font-size:11.5px;line-height:1.4;font-weight:600;color:var(--dsw-alias-label-secondary);letter-spacing:.01em}
.sas-modal-list{display:flex;flex-direction:column;gap:4px;max-height:190px;overflow:auto;border:1px solid var(--dsw-alias-border-l1);border-radius:9px;padding:8px 10px;background:var(--dsw-alias-bg-layer-2)}
.sas-modal-list-item{font-size:12px;line-height:1.5;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}
.sas-modal-game{font-size:13px;font-weight:600;line-height:1.4;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}
.sas-modal-foot{flex:none;display:flex;justify-content:flex-end;align-items:center;gap:8px;flex-wrap:wrap;padding:12px 16px;border-top:1px solid var(--dsw-alias-border-l1)}
.sas-modal-center{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:20px 10px;text-align:center;color:var(--dsw-alias-label-secondary);font-size:12.5px}
.sas-result-list{display:flex;flex-direction:column;gap:6px;max-height:280px;overflow:auto;border:1px solid var(--dsw-alias-border-l1);border-radius:9px;padding:8px;background:var(--dsw-alias-bg-layer-2)}
.sas-result-item{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;font-size:12px;line-height:1.5}
.sas-result-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.sas-result-name{color:var(--dsw-alias-label-primary);font-weight:550;overflow-wrap:anywhere}
.sas-result-meta{font-size:11.5px;line-height:1.5;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.sas-backup-list,.sas-history-list{display:flex;flex-direction:column;gap:8px}
.sas-backup-item{display:flex;align-items:center;justify-content:space-between;gap:10px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;padding:9px 11px;background:var(--dsw-alias-bg-layer-2)}
.sas-backup-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px;font-size:12px;line-height:1.45}
.sas-backup-name{font-weight:550;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}
.sas-backup-meta{font-size:11.5px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.sas-history-entry{border:1px solid var(--dsw-alias-border-l1);border-radius:10px;padding:9px 11px;background:var(--dsw-alias-bg-layer-2)}
.sas-history-summary{display:flex;align-items:center;gap:7px;flex-wrap:wrap;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-primary);cursor:pointer}
.sas-history-time{font-size:11.5px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.sas-history-body{display:flex;flex-direction:column;gap:7px;margin-top:9px;padding-top:9px;border-top:1px solid var(--dsw-alias-border-l1);font-size:11.5px;line-height:1.55;color:var(--dsw-alias-label-secondary)}
.sas-kv{display:flex;gap:6px;flex-wrap:wrap;overflow-wrap:anywhere}
.sas-kv b{font-weight:600;color:var(--dsw-alias-label-secondary)}
.sas-settings-pop{max-height:calc(100vh - 96px);overflow:auto;scrollbar-width:thin}
.sas-setting-divider{border-top:1px solid var(--dsw-alias-border-l1);padding-top:12px}
.sas-setting-status{display:flex;flex-direction:column;gap:5px}
.sas-status-row{display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:11.5px;line-height:1.5;color:var(--dsw-alias-label-secondary)}
.sas-status-row b{font-weight:600;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}
.sas-data-path{margin:0;padding:6px 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:7px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-secondary);font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11px;line-height:1.5;overflow-wrap:anywhere}
.sas-setting-actions{display:flex;flex-wrap:wrap;gap:8px}
.sas-danger-zone{flex:none;border-top:1px solid var(--dsw-alias-border-l1);padding:6px 14px;background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 4%,var(--dsw-alias-bg-layer-1))}
.sas-danger-toggle{appearance:none;display:flex;align-items:center;gap:6px;width:100%;border:0;background:transparent;padding:2px 0;color:var(--dsw-alias-label-secondary);font:inherit;font-size:11.5px;line-height:1.5;text-align:left;cursor:pointer}
.sas-danger-toggle:hover:not(:disabled){color:var(--dsw-alias-state-error-primary)}
.sas-danger-toggle:disabled{opacity:.55;cursor:default}
.sas-danger-toggle:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px;border-radius:4px}
.sas-danger-caret{margin-left:auto;font-size:10px}
.sas-danger-body{display:flex;flex-direction:column;gap:8px;margin-top:6px;padding-top:8px;border-top:1px dashed var(--dsw-alias-border-l1)}
.sas-danger-warning{margin:0;font-size:11.5px;line-height:1.6;color:var(--dsw-alias-label-secondary)}
.sas-danger-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.sas-btn.danger{color:var(--dsw-alias-state-error-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 45%,var(--dsw-alias-border-l2))}
.sas-btn.danger:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,var(--dsw-alias-bg-layer-2))}
.sas-backup-actions{display:flex;align-items:center;justify-content:flex-end;gap:6px;flex-wrap:wrap}
.sas-file-btn{position:relative;overflow:hidden}
.sas-file-input{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
.sas-btn.disabled{opacity:.5;cursor:default;pointer-events:none}
.sas-notice{margin:0;padding:7px 9px;border-radius:8px;border:1px solid var(--dsw-alias-border-l1);font-size:11.5px;line-height:1.55;overflow-wrap:anywhere;color:var(--dsw-alias-label-primary)}
.sas-notice.ok{border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 38%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 8%,transparent)}
.sas-notice.err{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 42%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,transparent)}
.sas-review-skipped{color:var(--dsw-alias-label-secondary)}
.sas-phrase-box{display:block;padding:7px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-base);font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:13px;line-height:1.5;letter-spacing:.02em;color:var(--dsw-alias-label-primary);user-select:all}
.sas-input-wrap{display:flex;flex-direction:column;gap:6px}
.sas-input-wrap .sas-input{width:100%;height:32px}
.sas-input.warn{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 45%,var(--dsw-alias-border-l2))}
.sas-form-error{margin:0;font-size:11.5px;line-height:1.5;color:var(--dsw-alias-state-error-primary)}
.sas-legal-open{flex:none;align-self:flex-start}
.sas-legal-meta{display:flex;flex-direction:column;gap:5px;min-width:0;padding:10px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-2);font-size:12px;line-height:1.5}
.sas-legal-name{font-size:13px;line-height:1.4;font-weight:650;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}
.sas-legal-meta-row{display:flex;align-items:flex-start;gap:8px;min-width:0}
.sas-legal-meta-row b{flex:none;min-width:82px;font-weight:600;color:var(--dsw-alias-label-secondary)}
.sas-legal-meta-row span{flex:1;min-width:0;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}
.sas-legal-tabs{align-self:flex-start;max-width:100%;flex-wrap:wrap}
.sas-legal-panel{display:flex;flex-direction:column;gap:7px;min-width:0}
.sas-legal-text{margin:0;padding:10px 12px;max-height:46vh;overflow:auto;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11.5px;line-height:1.6;white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;user-select:text;tab-size:2;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-border-l2) transparent}
.sas-legal-text:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
@media (max-width:600px){.sas-legal-meta-row{flex-direction:column;gap:1px}.sas-legal-meta-row b{min-width:0}.sas-legal-tabs{align-self:stretch}.sas-legal-text{max-height:40vh}}
@media (prefers-reduced-motion:reduce){.sas-spinner{animation:none}.sas-poster-art,.sas-switch-ui,.sas-switch-ui::after{transition:none}}
@media (max-width:900px){.sas-root{padding-left:14px;padding-right:14px;overflow:auto;height:auto;min-height:100%}.sas-body,.sas-body.gallery,.sas-body.gallery.with-detail,.sas-body.list{display:flex;flex-direction:column;flex:1}.sas-card{overflow:visible}.sas-list{max-height:240px}.sas-ach-list{max-height:none;overflow:visible}.sas-gallery-scroll{max-height:none;overflow:visible}.sas-detail-head{padding:14px 14px 10px}.sas-footer{flex-direction:column}.sas-poster-grid{grid-template-columns:repeat(auto-fill,minmax(130px,1fr))}.sas-modal-backdrop{padding:12px}.sas-write-bar{padding:10px 12px}}
`

    async function requestJson(path, options = {}) {
      let response
      try {
        response = await window.fetch(path, {
          credentials: 'same-origin',
          headers: { accept: 'application/json' },
          signal: options.signal,
        })
      } catch (error) {
        if (error?.name === 'AbortError') throw error
        throw new Error('网络请求失败')
      }
      let body = null
      try { body = await response.json() } catch { body = null }
      if (!response.ok || !body || body.ok !== true) {
        const error = new Error(body?.error?.message || `HTTP ${response.status}`)
        error.code = body?.error?.code
        throw error
      }
      return body
    }

    async function postJson(path, body) {
      let response
      try {
        response = await window.fetch(path, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify(body),
        })
      } catch {
        throw new Error('网络请求失败')
      }
      let data = null
      try { data = await response.json() } catch { data = null }
      if (!response.ok || !data || data.ok !== true) {
        const error = new Error(data?.error?.message || `HTTP ${response.status}`)
        error.code = data?.error?.code
        throw error
      }
      return data
    }

    function loadPrefs() {
      try {
        const raw = window.localStorage.getItem(PREFS_KEY)
        if (raw) {
          const parsed = JSON.parse(raw)
          return {
            view: parsed?.view === 'list' ? 'list' : 'gallery',
            artwork: parsed?.artwork !== false,
            timeDisplay: parsed?.timeDisplay === 'utc' ? 'utc' : 'local',
          }
        }
      } catch {}
      return { view: 'gallery', artwork: true, timeDisplay: 'local' }
    }

    function gameCoverUrl(appId) {
      return `${STEAM_COVER_BASE}/${appId}/library_600x900.jpg`
    }

    function formatDuration(minutes, t) {
      if (minutes === null || minutes === undefined || !Number.isFinite(Number(minutes)) || Number(minutes) <= 0) return null
      const m = Number(minutes)
      if (m < 60) return t('time.minutes', { n: Math.round(m) })
      const hours = m / 60
      if (hours < 10) return t('time.hours', { h: hours.toFixed(1) })
      return t('time.hours', { h: Math.round(hours).toLocaleString() })
    }

    function formatUnlockTime(seconds, timeDisplay = 'local') {
      if (seconds === null || seconds === undefined || !Number.isFinite(Number(seconds))) return null
      try {
        const text = new Intl.DateTimeFormat(undefined, {
          dateStyle: 'medium', timeStyle: 'short',
          timeZone: timeDisplay === 'utc' ? 'UTC' : undefined,
        }).format(new Date(Number(seconds) * 1000))
        return timeDisplay === 'utc' ? `${text} UTC` : text
      } catch { return null }
    }

    function formatTimestamp(value, timeDisplay = 'local') {
      if (value === null || value === undefined || value === '') return ''
      const date = new Date(value)
      if (Number.isNaN(date.getTime())) return String(value)
      try {
        const text = new Intl.DateTimeFormat(undefined, {
          dateStyle: 'medium', timeStyle: 'short',
          timeZone: timeDisplay === 'utc' ? 'UTC' : undefined,
        }).format(date)
        return timeDisplay === 'utc' ? `${text} UTC` : text
      } catch { return String(value) }
    }

    function formatBytes(bytes) {
      const n = Number(bytes)
      if (!Number.isFinite(n) || n < 0) return ''
      if (n < 1024) return `${n} B`
      if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
      return `${(n / (1024 * 1024)).toFixed(1)} MB`
    }

    function downloadTextFile(filename, text) {
      if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof Blob === 'undefined') {
        throw new Error('当前环境不支持文件下载')
      }
      const blob = new Blob([text], { type: 'application/json;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = filename
      link.style.display = 'none'
      document.body.appendChild(link)
      link.click()
      link.remove()
      const revoke = () => URL.revokeObjectURL(url)
      if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(() => window.requestAnimationFrame(revoke))
      else revoke()
    }

    const OUTCOMES = ['success', 'failed', 'skipped']
    const REASONS = ['protected', 'already-unlocked', 'already-locked', 'not-found', 'readback-mismatch', 'engine-failed', 'readback-failed', 'engine-error', 'not-executed']
    const ACTIONS = ['unlock', 'lock', 'unlock-all', 'lock-all', 'restore', 'backup', 'import-backup']
    const BACKUP_REASONS = ['manual', 'pre-unlock', 'pre-lock', 'pre-restore', 'imported']
    const RARE_THRESHOLD = 10

    function outcomeLabel(t, outcome) {
      return OUTCOMES.includes(outcome) ? t(`outcome.${outcome}`) : String(outcome ?? '')
    }

    function reasonLabel(t, reason) {
      if (reason === null || reason === undefined || reason === '') return ''
      return REASONS.includes(reason) ? t(`reason.${reason}`) : String(reason)
    }

    function actionLabel(t, action) {
      return ACTIONS.includes(action) ? t(`history.action.${action}`) : String(action ?? '')
    }

    function backupReasonLabel(t, reason) {
      return BACKUP_REASONS.includes(reason) ? t(`backup.reason.${reason}`) : String(reason ?? '')
    }

    function initials(name) {
      const clean = String(name ?? '').trim()
      if (!clean) return 'S'
      const latin = clean.match(/[A-Za-z0-9]/g)
      if (latin && latin.length > 0) return latin.slice(0, 2).join('').toUpperCase()
      return clean.slice(0, 1)
    }

    const IconCheck = ({ size = 15 }) => h('svg', { width: size, height: size, viewBox: '0 0 20 20', fill: 'none', 'aria-hidden': true }, h('path', { d: 'M4.5 10.5l3.6 3.6 7.4-8.2', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' }))
    const IconShield = ({ size = 15 }) => h('svg', { width: size, height: size, viewBox: '0 0 20 20', fill: 'none', 'aria-hidden': true }, h('path', { d: 'M10 2.5l5.5 2v4.7c0 3.3-2.1 5.9-5.5 7.3-3.4-1.4-5.5-4-5.5-7.3V4.5L10 2.5z', stroke: 'currentColor', strokeWidth: 1.45, strokeLinejoin: 'round' }), h('path', { d: 'M7.4 10l1.8 1.8 3.4-3.7', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' }))
    const IconAchievement = ({ size = 16 }) => h('svg', { width: size, height: size, viewBox: '0 0 20 20', fill: 'none', 'aria-hidden': true }, h('circle', { cx: 10, cy: 8, r: 4.1, stroke: 'currentColor', strokeWidth: 1.5 }), h('path', { d: 'M7.2 11.5L6 17l4-2 4 2-1.2-5.5', stroke: 'currentColor', strokeWidth: 1.5, strokeLinejoin: 'round' }))
    const IconList = ({ size = 30 }) => h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': true }, h('rect', { x: 5, y: 4, width: 14, height: 16, rx: 2.5, stroke: 'currentColor', strokeWidth: 1.5 }), h('path', { d: 'M8.5 9h7M8.5 12.5h5M8.5 16h6', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }))
    const IconRefresh = ({ size = 13 }) => h('svg', { width: size, height: size, viewBox: '0 0 20 20', fill: 'none', 'aria-hidden': true }, h('path', { d: 'M16 10a6 6 0 1 1-1.7-4.2M16 3.5v3.2h-3.2', stroke: 'currentColor', strokeWidth: 1.55, strokeLinecap: 'round', strokeLinejoin: 'round' }))
    const IconGalleryView = ({ size = 13 }) => h('svg', { width: size, height: size, viewBox: '0 0 20 20', fill: 'none', 'aria-hidden': true }, h('rect', { x: 3, y: 3, width: 6, height: 6, rx: 1.4, stroke: 'currentColor', strokeWidth: 1.5 }), h('rect', { x: 11, y: 3, width: 6, height: 6, rx: 1.4, stroke: 'currentColor', strokeWidth: 1.5 }), h('rect', { x: 3, y: 11, width: 6, height: 6, rx: 1.4, stroke: 'currentColor', strokeWidth: 1.5 }), h('rect', { x: 11, y: 11, width: 6, height: 6, rx: 1.4, stroke: 'currentColor', strokeWidth: 1.5 }))
    const IconListView = ({ size = 13 }) => h('svg', { width: size, height: size, viewBox: '0 0 20 20', fill: 'none', 'aria-hidden': true }, h('path', { d: 'M7.5 5.5h9M7.5 10h9M7.5 14.5h9', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }), h('circle', { cx: 4.3, cy: 5.5, r: 1, fill: 'currentColor' }), h('circle', { cx: 4.3, cy: 10, r: 1, fill: 'currentColor' }), h('circle', { cx: 4.3, cy: 14.5, r: 1, fill: 'currentColor' }))
    const IconSettings = ({ size = 13 }) => h('svg', { width: size, height: size, viewBox: '0 0 20 20', fill: 'none', 'aria-hidden': true }, h('circle', { cx: 10, cy: 10, r: 2.6, stroke: 'currentColor', strokeWidth: 1.5 }), h('path', { d: 'M10 2.8v1.8M10 15.4v1.8M2.8 10h1.8M15.4 10h1.8M4.9 4.9l1.3 1.3M13.8 13.8l1.3 1.3M15.1 4.9l-1.3 1.3M6.2 13.8l-1.3 1.3', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }))
    const IconClose = ({ size = 14 }) => h('svg', { width: size, height: size, viewBox: '0 0 20 20', fill: 'none', 'aria-hidden': true }, h('path', { d: 'M5 5l10 10M15 5L5 15', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' }))
    const IconUnlock = ({ size = 13 }) => h('svg', { width: size, height: size, viewBox: '0 0 20 20', fill: 'none', 'aria-hidden': true }, h('rect', { x: 4, y: 9, width: 12, height: 8.5, rx: 2, stroke: 'currentColor', strokeWidth: 1.5 }), h('path', { d: 'M7 9V6.5a3 3 0 0 1 5.7-1.3', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }), h('circle', { cx: 10, cy: 13.2, r: 1.15, fill: 'currentColor' }))
    const IconLock = ({ size = 13 }) => h('svg', { width: size, height: size, viewBox: '0 0 20 20', fill: 'none', 'aria-hidden': true }, h('rect', { x: 4, y: 9, width: 12, height: 8.5, rx: 2, stroke: 'currentColor', strokeWidth: 1.5 }), h('path', { d: 'M6.8 9V6.5a3.2 3.2 0 0 1 6.4 0V9', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }), h('circle', { cx: 10, cy: 13.2, r: 1.15, fill: 'currentColor' }))
    const IconBackup = ({ size = 13 }) => h('svg', { width: size, height: size, viewBox: '0 0 20 20', fill: 'none', 'aria-hidden': true }, h('path', { d: 'M10 3v9M6.8 8.9L10 12l3.2-3.1M4 14v2.2h12V14', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' }))
    const IconRestore = ({ size = 13 }) => h('svg', { width: size, height: size, viewBox: '0 0 20 20', fill: 'none', 'aria-hidden': true }, h('path', { d: 'M10 12V3M6.8 6.1L10 3l3.2 3.1M4 14v2.2h12V14', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' }))
    const IconHistory = ({ size = 13 }) => h('svg', { width: size, height: size, viewBox: '0 0 20 20', fill: 'none', 'aria-hidden': true }, h('path', { d: 'M3.5 10a6.5 6.5 0 1 0 1.9-4.6M3.5 4v3.6h3.6M10 6.5V10l2.5 1.7', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' }))

    function PanelIcon({ size = 20, active = false }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': true,
        style: { display: 'block', color: active ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-label-secondary)' },
      },
        h('rect', { x: 4, y: 4, width: 16, height: 16, rx: 4, stroke: 'currentColor', strokeWidth: 1.7 }),
        h('path', { d: 'M8 9h8M8 12.5h5M8 16h3.2', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' }),
        h('path', { d: 'M13.6 15.6l1.8 1.8 3-3.3', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' }))
    }

    function StatusPill({ kind, children }) {
      return h('span', { className: `sas-pill ${kind ?? ''}` }, h('i', { className: 'sas-dot', 'aria-hidden': true }), children)
    }

    function LoadingLine({ label }) {
      return h('span', { className: 'sas-loading', role: 'status' }, h('i', { className: 'sas-spinner', 'aria-hidden': true }), label)
    }

    function LibraryState({ icon, title, text, detail, action, error = false }) {
      return h('div', { className: 'sas-state', role: error ? 'alert' : 'status' },
        h('div', { className: `sas-state-mark ${error ? 'error' : ''}` }, icon),
        h('p', { className: 'sas-state-title' }, title),
        text ? h('p', { className: 'sas-state-text' }, text) : null,
        detail ? h('p', { className: 'sas-state-note' }, detail) : null,
        action ?? null)
    }

    /** Optional artwork loaded from official Steam CDNs. Tries each source in
     * order (e.g. portrait cover, then engine header); on failure it simply
     * disappears, leaving the parent's monogram/vector placeholder visible. */
    function ArtworkImg({ src, fallbackSrc, className, eager = false }) {
      const sources = useMemo(() => [src, fallbackSrc].filter(Boolean), [src, fallbackSrc])
      const [stage, setStage] = useState(0)
      useEffect(() => { setStage(0) }, [src, fallbackSrc])
      const url = sources[stage]
      if (!url) return null
      return h('img', {
        src: url, alt: '', className: `sas-art-img ${className ?? ''}`,
        // Game covers are eager: native lazy-loading inside the nested gallery
        // scroller could leave every card below the first two rows on its
        // monogram fallback. Achievement icons stay lazy (they are numerous
        // and sit in a normal scrolling list).
        loading: eager ? 'eager' : 'lazy', decoding: 'async', draggable: false, referrerPolicy: 'no-referrer',
        onError: () => setStage(current => current + 1),
      })
    }

    function ViewSwitch({ view, onChange, t }) {
      const options = [
        ['gallery', t('view.gallery'), IconGalleryView],
        ['list', t('view.list'), IconListView],
      ]
      return h('div', { className: 'sas-seg', role: 'group', 'aria-label': t('settings.view') },
        options.map(([key, label, Icon]) => h('button', {
          key, type: 'button', className: `sas-seg-btn ${view === key ? 'active' : ''}`, 'aria-pressed': view === key,
          onClick: () => { if (view !== key) onChange(key) },
        }, h(Icon, { size: 13 }), label)))
    }

    function AchievementRow({ item, t, appId, showArtwork, selectable, checked, disabled, onToggle, timeDisplay = 'local' }) {
      const unlockedText = formatUnlockTime(item.unlockTime, timeDisplay)
      const iconSrc = showArtwork && item.hasIcon
        ? (item.isAchieved ? (item.iconNormalUrl || item.iconLockedUrl) : (item.iconLockedUrl || item.iconNormalUrl))
        : null
      return h('div', { className: `sas-ach ${item.isAchieved ? 'unlocked' : 'locked'}`, role: 'listitem' },
        h('input', {
          type: 'checkbox', className: 'sas-check', checked: Boolean(checked), disabled: !selectable || Boolean(disabled),
          'aria-label': t('selection.aria', { name: item.name }), title: !selectable ? t('selection.protectedHint') : null,
          onChange: () => { if (selectable && !disabled) onToggle() },
        }),
        h('div', { className: 'sas-ach-icon' },
          item.isAchieved ? h(IconCheck, { size: 16 }) : h(IconAchievement, { size: 15 }),
          iconSrc ? h(ArtworkImg, { src: iconSrc, className: 'sas-ach-img' }) : null),
        h('div', { className: 'sas-ach-main' },
          h('div', { className: 'sas-ach-top' },
            h('span', { className: 'sas-ach-name' }, item.name),
            h('div', { className: 'sas-row' },
              item.protected ? h('span', { className: 'sas-tag warn', title: t('detail.protectedHint') }, h(IconShield, { size: 11 }), t('detail.protected')) : null,
              h('span', { className: `sas-tag ${item.isAchieved ? 'ok' : ''}` }, item.isAchieved ? t('detail.filterUnlocked') : t('detail.locked')))),
          h('p', { className: 'sas-ach-desc' }, item.description || t('common.noDescription')),
          h('div', { className: 'sas-ach-meta' },
            h('span', null, item.globalPercent === null ? t('detail.globalUnknown') : t('detail.global', { percent: Number(item.globalPercent).toFixed(1) })),
            item.isAchieved ? h('span', null, unlockedText ? t('detail.unlockAt', { time: unlockedText }) : t('detail.filterUnlocked')) : null,
            h('span', { style: { opacity: .65, fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace', fontSize: '10.5px' }, title: item.id }, item.id))))
    }

    function AchievementsPanel({ t, app, achievements, phase, error, onRetry, showArtwork, closable = false, onClose,
      selectedIds = [], onToggleSelect, onClearSelection, onSelectVisible, onUnlockSelected, onLockSelected, onManualBackup, onOpenRestore,
      onDangerAction, busy = false, timeDisplay = 'local' }) {
      const [query, setQuery] = useState('')
      const [filter, setFilter] = useState('all')
      const [dangerOpen, setDangerOpen] = useState(false)

      useEffect(() => {
        setQuery('')
        setFilter('all')
        setDangerOpen(false)
      }, [app?.appId])

      const stats = useMemo(() => {
        const unlocked = achievements.filter(item => item.isAchieved).length
        const protectedCount = achievements.filter(item => item.protected).length
        const rareCount = achievements.filter(item => item.globalPercent !== null && item.globalPercent !== undefined
          && Number.isFinite(Number(item.globalPercent)) && Number(item.globalPercent) < RARE_THRESHOLD).length
        const unlockableAll = achievements.filter(item => !item.protected && !item.isAchieved).length
        const lockableAll = achievements.filter(item => !item.protected && item.isAchieved).length
        return { unlocked, locked: achievements.length - unlocked, protectedCount, rareCount, unlockableAll, lockableAll, total: achievements.length }
      }, [achievements])

      const visible = useMemo(() => {
        const q = query.trim().toLowerCase()
        let list = achievements
        if (filter === 'unlocked') list = list.filter(item => item.isAchieved)
        else if (filter === 'locked') list = list.filter(item => !item.isAchieved)
        else if (filter === 'rare') list = list.filter(item => item.globalPercent !== null && item.globalPercent !== undefined
          && Number.isFinite(Number(item.globalPercent)) && Number(item.globalPercent) < RARE_THRESHOLD)
        else if (filter === 'protected') list = list.filter(item => item.protected)
        if (q) list = list.filter(item => String(item.name).toLowerCase().includes(q) || String(item.description).toLowerCase().includes(q) || String(item.id).toLowerCase().includes(q))
        return list.slice().sort((a, b) => Number(a.isAchieved) - Number(b.isAchieved))
      }, [achievements, query, filter])

      const filters = [
        ['all', t('detail.filterAll'), stats.total],
        ['locked', t('detail.filterLocked'), stats.locked],
        ['unlocked', t('detail.filterUnlocked'), stats.unlocked],
        ['rare', t('detail.filterRare'), stats.rareCount],
        ['protected', t('detail.filterProtected'), stats.protectedCount],
      ]

      const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds])
      const selectedItems = useMemo(() => achievements.filter(item => selectedSet.has(item.id)), [achievements, selectedSet])
      const unlockableCount = selectedItems.filter(item => !item.protected && !item.isAchieved).length
      const lockableCount = selectedItems.filter(item => !item.protected && item.isAchieved).length
      const selectedCount = selectedItems.length
      const selectableVisible = visible.filter(item => !item.protected)
      const unselectedVisibleIds = selectableVisible.filter(item => !selectedSet.has(item.id)).map(item => item.id)
      const allVisibleSelected = selectableVisible.length > 0 && unselectedVisibleIds.length === 0

      if (!app) {
        return h('section', { className: 'sas-card sas-detail-card', 'aria-label': t('library.choose') },
          h(LibraryState, { icon: h(IconAchievement, { size: 20 }), title: t('library.choose'), text: t('library.chooseHint') }))
      }

      const percent = stats.total > 0 ? Math.round((stats.unlocked / stats.total) * 1000) / 10 : 0
      return h('section', { className: 'sas-card sas-detail-card', 'aria-label': app.name },
        h('div', { className: 'sas-detail-head' },
          h('div', { className: 'sas-detail-title-row' },
            h('div', { className: 'sas-grow' },
              h('h2', { className: 'sas-detail-title' }, app.name),
              h('div', { className: 'sas-detail-sub' },
                h('span', null, t('detail.appId', { id: app.appId })),
                app.playtimeMinutes > 0 ? h('span', null, t('detail.playtime', { time: formatDuration(app.playtimeMinutes, t) })) : null,
                stats.protectedCount > 0 ? h('span', { className: 'sas-tag warn', title: t('detail.protectedHint') }, h(IconShield, { size: 12 }), t('detail.protectedCount', { n: stats.protectedCount })) : null)),
            closable ? h('button', { type: 'button', className: 'sas-icon-btn', onClick: onClose, 'aria-label': t('detail.close'), title: t('detail.close') }, h(IconClose)) : null),
          h('div', { className: 'sas-detail-actions' },
            h('button', { type: 'button', className: 'sas-btn small', disabled: busy || phase === 'loading', onClick: onManualBackup, title: t('backup.button') }, h(IconBackup), t('backup.button')),
            h('button', { type: 'button', className: 'sas-btn small', disabled: busy || phase === 'loading', onClick: onOpenRestore, title: t('backup.restoreButton') }, h(IconRestore), t('backup.restoreButton'))),
          phase === 'ready' ? h('div', { className: 'sas-detail-progress' },
            h('span', { className: 'sas-hint', style: { whiteSpace: 'nowrap' } }, t('detail.unlockedCount', { unlocked: stats.unlocked, total: stats.total })),
            h('div', { className: 'sas-progress', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': percent }, h('i', { style: { width: `${Math.max(0, Math.min(100, percent))}%` } })),
            h('span', { className: 'sas-hint', style: { fontVariantNumeric: 'tabular-nums', minWidth: '38px', textAlign: 'right' } }, `${percent}%`)) : null,
          h('div', { className: 'sas-detail-tools', role: 'toolbar', 'aria-label': t('detail.search') },
            filters.map(([key, label, count]) => h('button', {
              key, type: 'button', className: `sas-chip ${filter === key ? 'active' : ''}`, 'aria-pressed': filter === key,
              onClick: () => setFilter(key),
            }, label, h('span', { className: 'sas-chip-n' }, count))),
            h('input', { className: 'sas-input', type: 'search', value: query, placeholder: t('detail.search'), 'aria-label': t('detail.search'), onChange: event => setQuery(event.target.value) }))),
        phase === 'loading' ? h('div', { className: 'sas-state', role: 'status' }, h(LoadingLine, { label: t('detail.loading') })) : null,
        phase === 'error' ? h(LibraryState, {
          icon: h(IconAchievement, { size: 20 }), error: true, title: t('library.errorTitle'), text: error || t('error.unknown'), detail: t('library.errorHint'),
          action: h('button', { type: 'button', className: 'sas-btn primary', onClick: onRetry }, h(IconRefresh), t('status.retry')),
        }) : null,
        phase === 'ready' && stats.total === 0 ? h(LibraryState, { icon: h(IconList, { size: 24 }), title: t('library.noAchievements'), text: t('library.noAchievementsHint') }) : null,
        phase === 'ready' && stats.total > 0 && visible.length === 0 ? h(LibraryState, { icon: h(IconList, { size: 24 }), title: t('detail.noMatch') }) : null,
        phase === 'ready' && visible.length > 0 ? h('div', { className: 'sas-ach-list', role: 'list' },
          visible.map(item => h(AchievementRow, {
            key: item.id, item, t, appId: app.appId, showArtwork, timeDisplay,
            selectable: !item.protected, checked: selectedSet.has(item.id), disabled: busy,
            onToggle: () => onToggleSelect(item.id),
          }))) : null,
        h('div', { className: 'sas-danger-zone' },
          h('button', {
            type: 'button', className: 'sas-danger-toggle', 'aria-expanded': dangerOpen, disabled: busy || phase !== 'ready',
            onClick: () => setDangerOpen(open => !open), title: t('danger.summary'),
          }, h(IconShield, { size: 12 }), t('danger.toggle'),
            h('span', { className: 'sas-danger-caret', 'aria-hidden': true }, dangerOpen ? '▴' : '▾')),
          dangerOpen ? h('div', { className: 'sas-danger-body' },
            h('p', { className: 'sas-danger-warning' }, t('danger.note')),
            h('div', { className: 'sas-danger-actions' },
              h('button', {
                type: 'button', className: 'sas-btn small danger', title: t('danger.unlockExplain'),
                disabled: busy || phase !== 'ready' || stats.unlockableAll === 0,
                onClick: () => onDangerAction('unlock-all'),
              }, `${t('danger.unlockAll')}${stats.unlockableAll > 0 ? ` (${stats.unlockableAll})` : ''}`),
              h('button', {
                type: 'button', className: 'sas-btn small danger', title: t('danger.lockExplain'),
                disabled: busy || phase !== 'ready' || stats.lockableAll === 0,
                onClick: () => onDangerAction('lock-all'),
              }, `${t('danger.lockAll')}${stats.lockableAll > 0 ? ` (${stats.lockableAll})` : ''}`))) : null),
        h('div', { className: 'sas-write-bar' },
          h('div', { className: 'sas-write-info' },
            h('span', { className: 'sas-write-count' }, t('selection.count', { n: selectedCount })),
            phase === 'ready' && selectableVisible.length > 0
              ? h('button', {
                type: 'button', className: 'sas-link-btn', disabled: busy || unselectedVisibleIds.length === 0,
                onClick: () => onSelectVisible(unselectedVisibleIds),
              }, allVisibleSelected ? t('selection.allSelected') : t('selection.selectAll', { n: unselectedVisibleIds.length }))
              : null,
            selectedCount > 0 ? h('button', { type: 'button', className: 'sas-link-btn', disabled: busy, onClick: onClearSelection }, t('selection.clear')) : null,
            stats.protectedCount > 0 ? h('span', { className: 'sas-write-note', title: t('detail.protectedHint') }, t('selection.protectedNote')) : null),
          h('div', { className: 'sas-write-actions' },
            h('button', {
              type: 'button', className: 'sas-btn', disabled: busy || phase !== 'ready' || unlockableCount === 0,
              onClick: onUnlockSelected, title: t('action.unlockSelected'),
            }, h(IconUnlock), unlockableCount > 0 ? `${t('action.unlockSelected')} (${unlockableCount})` : t('action.unlockSelected')),
            h('button', {
              type: 'button', className: 'sas-btn', disabled: busy || phase !== 'ready' || lockableCount === 0,
              onClick: onLockSelected, title: t('action.lockSelected'),
            }, h(IconLock), lockableCount > 0 ? `${t('action.lockSelected')} (${lockableCount})` : t('action.lockSelected')))))
    }

    function ResultList({ t, results }) {
      if (!Array.isArray(results) || results.length === 0) return null
      return h('div', { className: 'sas-result-list' },
        results.map((item, index) => {
          const outcome = item.outcome || 'failed'
          const cls = outcome === 'success' ? 'ok' : outcome === 'failed' ? 'err' : 'skip'
          const meta = item.reason ? reasonLabel(t, item.reason) : ''
          return h('div', { key: item.id || `${index}`, className: 'sas-result-item' },
            h('div', { className: 'sas-result-main' },
              h('span', { className: 'sas-result-name' }, item.name || item.id || ''),
              meta ? h('span', { className: 'sas-result-meta' }, meta) : null),
            h('span', { className: `sas-tag ${cls}` }, outcomeLabel(t, outcome)))
        }))
    }

    function ModalBackdrop({ closeable, onClose, children }) {
      return h('div', {
        className: 'sas-modal-backdrop',
        onMouseDown: event => { if (closeable && event.target === event.currentTarget) onClose() },
      }, children)
    }

    function trapModalFocus(event) {
      if (event.key !== 'Tab') return
      const modal = event.currentTarget
      const focusable = Array.from(modal.querySelectorAll('button:not([disabled]), input:not([disabled]), summary, [tabindex]:not([tabindex="-1"])'))
        .filter(element => element.offsetParent !== null)
      if (focusable.length === 0) { event.preventDefault(); return }
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      const active = document.activeElement
      if (event.shiftKey) {
        if (active === first || !modal.contains(active)) { event.preventDefault(); last.focus() }
      } else if (active === last || !modal.contains(active)) {
        event.preventDefault()
        first.focus()
      }
    }

    function ActionDialog({ t, dialog, onConfirm, onClose, onDangerInputChange, onDangerSubmit, timeDisplay = 'local' }) {
      if (!dialog) return null
      const action = dialog.action
      const phase = dialog.phase
      const danger = action === 'unlock-all' || action === 'lock-all'
      const unlockLike = action === 'unlock' || action === 'unlock-all'
      const lockLike = action === 'lock' || action === 'lock-all'
      const closeable = phase !== 'applying' && phase !== 'danger-checking'
      const title = phase === 'error'
        ? t('action.errorTitle')
        : phase === 'result'
          ? (action === 'backup' ? t('action.backupDoneTitle') : t('action.resultTitle'))
          : phase === 'review'
            ? t('action.reviewTitle')
            : unlockLike
              ? (danger ? t('danger.unlockTitle') : t('action.unlockTitle'))
              : lockLike
                ? (danger ? t('danger.lockTitle') : t('action.lockTitle'))
                : action === 'restore'
                  ? t('action.restoreTitle')
                  : t('backup.button')
      const gameLine = h('div', { className: 'sas-modal-game' },
        action === 'backup' && phase !== 'error'
          ? t('library.title')
          : t('action.gameLine', { name: dialog.appName || '', appId: dialog.appId }))
      let body
      let footer
      if (phase === 'confirm') {
        if (action === 'restore') {
          body = [
            gameLine,
            h('p', { className: 'sas-modal-warning' }, t('action.restoreWarning')),
            h('div', { className: 'sas-kv' }, h('b', null, t('backup.file')), h('span', null, dialog.backup?.file || '')),
            h('div', { className: 'sas-kv' }, h('b', null, t('history.action.backup')), h('span', null, `${formatTimestamp(dialog.backup?.createdAt, timeDisplay)}${dialog.backup?.bytes ? ` · ${formatBytes(dialog.backup.bytes)}` : ''}`)),
            h('p', { className: 'sas-modal-note' }, t('action.applyNote')),
          ]
          footer = [
            h('button', { key: 'cancel', type: 'button', className: 'sas-btn', autoFocus: true, onClick: onClose }, t('action.cancel')),
            h('button', { key: 'confirm', type: 'button', className: 'sas-btn primary', onClick: onConfirm }, t('action.confirmRestore')),
          ]
        } else {
          const items = Array.isArray(dialog.items) ? dialog.items : []
          body = [
            gameLine,
            h('p', { className: 'sas-modal-warning' }, t('action.riskWarning')),
            h('div', { className: 'sas-modal-section-label' }, t('action.itemsToChange', { n: items.length })),
            h('div', { className: 'sas-modal-list' }, items.map(item => h('div', { key: item.id, className: 'sas-modal-list-item' }, item.name || item.id))),
            h('p', { className: 'sas-modal-note' }, t('action.applyNote')),
          ]
          footer = [
            h('button', { key: 'cancel', type: 'button', className: 'sas-btn', autoFocus: true, onClick: onClose }, t('action.cancel')),
            h('button', { key: 'confirm', type: 'button', className: 'sas-btn primary', onClick: onConfirm },
              unlockLike ? t('action.confirmUnlock', { n: items.length }) : t('action.confirmLock', { n: items.length })),
          ]
        }
      } else if (phase === 'danger-input') {
        const typed = typeof dialog.typed === 'string' ? dialog.typed : ''
        const expectedPhrase = typeof dialog.expectedPhrase === 'string' ? dialog.expectedPhrase : ''
        const phraseOk = typed.trim().length > 0 && typed.trim() === expectedPhrase
        body = [
          gameLine,
          h('p', { className: 'sas-modal-warning' }, t('action.riskWarning')),
          h('p', { className: 'sas-modal-warning' }, action === 'unlock-all' ? t('danger.unlockExplain') : t('danger.lockExplain')),
          h('p', { className: 'sas-modal-note' }, t('danger.reviewNote')),
          h('div', { className: 'sas-modal-section-label' }, t('danger.phraseLabel')),
          h('code', { className: 'sas-phrase-box' }, expectedPhrase),
          h('div', { className: 'sas-input-wrap' },
            h('input', {
              className: `sas-input ${typed.length > 0 && !phraseOk ? 'warn' : ''}`, type: 'text', value: typed,
              autoFocus: true, autoComplete: 'off', autoCapitalize: 'off', spellCheck: false,
              placeholder: t('danger.phrasePlaceholder', { phrase: expectedPhrase }), 'aria-label': t('danger.phraseLabel'),
              onChange: event => onDangerInputChange(event.target.value),
              onKeyDown: event => { if (event.key === 'Enter' && phraseOk) { event.preventDefault(); onDangerSubmit() } },
            }),
            typed.length > 0 && !phraseOk ? h('p', { className: 'sas-form-error', role: 'alert' }, t('danger.phraseMismatch')) : null),
        ]
        footer = [
          h('button', { key: 'cancel', type: 'button', className: 'sas-btn', onClick: onClose }, t('action.cancel')),
          h('button', { key: 'check', type: 'button', className: 'sas-btn danger', disabled: !phraseOk, onClick: onDangerSubmit }, t('danger.check')),
        ]
      } else if (phase === 'danger-checking') {
        body = h('div', { className: 'sas-modal-center', role: 'status' }, h(LoadingLine, { label: t('danger.checking') }))
      } else if (phase === 'review') {
        const preview = dialog.preview || {}
        const items = Array.isArray(preview.items) ? preview.items : []
        const skipped = Array.isArray(preview.skipped) ? preview.skipped : []
        body = [
          gameLine,
          dialog.changed ? h('p', { className: 'sas-modal-warning' }, t('action.reviewChanged')) : null,
          danger ? h('p', { className: 'sas-modal-warning' }, t('danger.reviewWarning')) : null,
          h('p', { className: 'sas-modal-warning' }, t('action.riskWarning')),
          h('p', { className: 'sas-modal-text' }, t('action.reviewSummary', { n: items.length, m: skipped.length })),
          items.length > 0 ? h(React.Fragment, null,
            h('div', { className: 'sas-modal-section-label' }, t('action.itemsToChange', { n: items.length })),
            h('div', { className: 'sas-modal-list' }, items.map(item => h('div', { key: item.id, className: 'sas-modal-list-item' }, item.name || item.id)))) : null,
          skipped.length > 0 ? h(React.Fragment, null,
            h('div', { className: 'sas-modal-section-label' }, t('action.reviewSkipped', { n: skipped.length })),
            h('div', { className: 'sas-modal-list' }, skipped.map(item => h('div', { key: item.id, className: 'sas-modal-list-item sas-review-skipped' }, `${item.name || item.id} — ${reasonLabel(t, item.reason)}`)))) : null,
          h('p', { className: 'sas-modal-note' }, t('action.reviewBackupNote')),
        ]
        const reviewCount = items.length
        footer = [
          h('button', { key: 'cancel', type: 'button', className: 'sas-btn', autoFocus: true, onClick: onClose }, t('action.cancel')),
          h('button', { key: 'confirm', type: 'button', className: 'sas-btn primary', disabled: reviewCount === 0, onClick: onConfirm },
            unlockLike ? t('action.confirmUnlock', { n: reviewCount }) : t('action.confirmLock', { n: reviewCount })),
        ]
      } else if (phase === 'applying') {
        body = h('div', { className: 'sas-modal-center', role: 'status' }, h(LoadingLine, { label: action === 'restore' ? t('action.restoring') : t('action.applying') }))
      } else if (phase === 'error') {
        body = [
          action && action !== 'backup' ? gameLine : null,
          h('p', { className: 'sas-modal-text' }, dialog.error || t('error.unknown')),
          h('p', { className: 'sas-modal-note' }, t('action.errorHint')),
        ]
        footer = [h('button', { key: 'close', type: 'button', className: 'sas-btn primary', autoFocus: true, onClick: onClose }, t('action.close'))]
      } else {
        const result = dialog.result || {}
        const preBackup = result.backup || dialog.backup || null
        if (action === 'backup') {
          const backup = dialog.backup || result.backup
          body = [
            h('p', { className: 'sas-modal-text' }, t('backup.doneBody')),
            backup ? h('div', { className: 'sas-modal-list' },
              h('div', { className: 'sas-kv' }, h('b', null, t('backup.file')), h('span', null, backup.file || '')),
              backup.path ? h('div', { className: 'sas-kv' }, h('b', null, t('backup.path')), h('span', null, backup.path)) : null,
              h('div', { className: 'sas-kv' }, h('b', null, formatTimestamp(backup.createdAt, timeDisplay)), h('span', null, backup.bytes ? formatBytes(backup.bytes) : ''))) : null,
          ]
        } else if (action === 'restore') {
          const restoreOk = result.success !== false && result.readbackMatched !== false
          const statsApplied = Number(result.importSummary?.stats_applied)
          body = [
            gameLine,
            h('p', { className: restoreOk ? 'sas-modal-text' : 'sas-modal-warning' }, restoreOk ? t('action.restoreDone') : t('action.restoreFailed')),
            result.message ? h('p', { className: 'sas-modal-note' }, String(result.message)) : null,
            Number.isFinite(statsApplied) && statsApplied > 0 ? h('p', { className: 'sas-modal-note' }, t('action.restoreStats', { n: statsApplied })) : null,
            result.restoredFrom || dialog.backup?.file ? h('div', { className: 'sas-kv' }, h('b', null, t('action.restoredFrom')), h('span', null, result.restoredFrom || dialog.backup.file)) : null,
            preBackup?.file ? h('div', { className: 'sas-kv' }, h('b', null, t('action.preWriteBackup', { file: preBackup.file }))) : null,
            result.readbackMatched === false ? h('p', { className: 'sas-modal-warning' }, t('action.readbackMismatch')) : null,
          ]
        } else {
          const summary = result.summary || { succeeded: 0, failed: 0, skipped: 0 }
          const results = Array.isArray(result.results) ? result.results : []
          const unexpected = Array.isArray(result.unexpectedChanges) ? result.unexpectedChanges.length : 0
          const skippedCount = summary.skipped ?? 0
          body = [
            gameLine,
            result.success === false ? h('p', { className: 'sas-modal-warning' }, t('action.operationIncomplete')) : null,
            h('p', { className: 'sas-modal-text' }, skippedCount > 0
              ? t('action.summarySkipped', { succeeded: summary.succeeded ?? 0, failed: summary.failed ?? 0, skipped: skippedCount })
              : t('action.summary', { succeeded: summary.succeeded ?? 0, failed: summary.failed ?? 0 }), ' · ',
              result.readbackMatched === true ? t('action.readbackOk') : t('action.readbackMismatch')),
            unexpected > 0 ? h('p', { className: 'sas-modal-warning' }, t('action.unexpectedChanges', { n: unexpected })) : null,
            preBackup?.file ? h('div', { className: 'sas-kv' }, h('b', null, t('action.preWriteBackup', { file: preBackup.file }))) : null,
            results.length > 0 ? h(ResultList, { t, results }) : h('p', { className: 'sas-modal-note' }, t('action.noDetails')),
          ]
        }
        footer = [h('button', { key: 'done', type: 'button', className: 'sas-btn primary', autoFocus: true, onClick: onClose }, t('action.done'))]
      }
      return h(ModalBackdrop, { closeable, onClose },
        h('div', { className: 'sas-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title, onKeyDown: trapModalFocus },
          h('div', { className: 'sas-modal-head' },
            h('h2', { className: 'sas-modal-title' }, title),
            closeable ? h('button', { type: 'button', className: 'sas-icon-btn', onClick: onClose, 'aria-label': t('action.close'), title: t('action.close') }, h(IconClose)) : null),
          h('div', { className: 'sas-modal-body' }, Array.isArray(body) ? h(React.Fragment, null, ...body) : body),
          footer ? h('div', { className: 'sas-modal-foot' }, h(React.Fragment, null, ...footer)) : null))
    }

    function BackupPickerDialog({ t, picker, onClose, onChoose, onRetry, onExport, onImportFile, timeDisplay = 'local' }) {
      if (!picker) return null
      const working = typeof picker.workingFile === 'string' && picker.workingFile.length > 0
      const importing = working && picker.workingFile === '__import__'
      const lockedForImport = working || picker.phase === 'loading'
      let content
      if (picker.phase === 'loading') {
        content = h('div', { className: 'sas-modal-center', role: 'status' }, h(LoadingLine, { label: t('restore.loading') }))
      } else if (picker.phase === 'error') {
        content = [
          h('p', { className: 'sas-modal-text' }, picker.error || t('error.unknown')),
          h('button', { type: 'button', className: 'sas-btn primary', onClick: onRetry }, h(IconRefresh), t('status.retry')),
        ]
      } else {
        const items = Array.isArray(picker.items) ? picker.items : []
        content = items.length === 0
          ? h('p', { className: 'sas-modal-note' }, t('restore.empty'))
          : h('div', { className: 'sas-backup-list' }, items.map(item =>
            h('div', { key: item.file, className: 'sas-backup-item' },
              h('div', { className: 'sas-backup-main' },
                h('span', { className: 'sas-backup-name' }, item.file),
                h('span', { className: 'sas-backup-meta' }, [backupReasonLabel(t, item.reason), formatTimestamp(item.createdAt, timeDisplay), formatBytes(item.bytes)].filter(Boolean).join(' · '))),
              h('div', { className: 'sas-backup-actions' },
                h('button', { type: 'button', className: 'sas-btn small', disabled: working, onClick: () => onExport(item) }, t('backup.exportButton')),
                h('button', { type: 'button', className: 'sas-btn small primary', disabled: working, onClick: () => onChoose(item) }, t('restore.use'))))))
      }
      return h(ModalBackdrop, { closeable: !working, onClose },
        h('div', { className: 'sas-modal wide', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('restore.title'), onKeyDown: trapModalFocus },
          h('div', { className: 'sas-modal-head' },
            h('h2', { className: 'sas-modal-title' }, t('restore.title')),
            h('button', { type: 'button', className: 'sas-icon-btn', autoFocus: true, disabled: working, onClick: onClose, 'aria-label': t('restore.close'), title: t('restore.close') }, h(IconClose))),
          h('div', { className: 'sas-modal-body' },
            h('div', { className: 'sas-modal-game' }, t('action.gameLine', { name: picker.appName || '', appId: picker.appId })),
            working ? h('p', { className: 'sas-notice', role: 'status' }, importing ? t('backup.importing') : t('backup.exporting', { file: picker.workingFile })) : null,
            picker.notice ? h('p', { className: `sas-notice ${picker.notice.kind === 'ok' ? 'ok' : 'err'}`, role: picker.notice.kind === 'ok' ? 'status' : 'alert' }, picker.notice.text) : null,
            Array.isArray(content) ? h(React.Fragment, null, ...content) : content,
            h('p', { className: 'sas-modal-note' }, t('backup.importHint'))),
          h('div', { className: 'sas-modal-foot' },
            h('label', { className: `sas-btn small sas-file-btn ${lockedForImport ? 'disabled' : ''}`, title: t('backup.importHint') },
              importing ? t('backup.importing') : t('backup.importButton'),
              h('input', {
                type: 'file', accept: '.json,application/json', className: 'sas-file-input', disabled: lockedForImport,
                onChange: onImportFile, 'aria-label': t('backup.importButton'),
              })),
            h('button', { type: 'button', className: 'sas-btn', disabled: working, onClick: onClose }, t('action.close')))))
    }

    function HistoryDialog({ t, open, state, onClose, onReload, timeDisplay = 'local' }) {
      if (!open) return null
      const entries = Array.isArray(state.entries) ? state.entries : []
      let body
      if (state.phase === 'loading') {
        body = h('div', { className: 'sas-modal-center', role: 'status' }, h(LoadingLine, { label: t('history.loading') }))
      } else if (state.phase === 'error') {
        body = [
          h('p', { className: 'sas-modal-text' }, state.error || t('error.unknown')),
          h('button', { type: 'button', className: 'sas-btn primary', onClick: onReload }, h(IconRefresh), t('status.retry')),
        ]
      } else if (entries.length === 0) {
        body = h('p', { className: 'sas-modal-note' }, t('history.empty'))
      } else {
        body = h('div', { className: 'sas-history-list' }, entries.map(entry => {
          const summary = entry.summary || { succeeded: 0, failed: 0, skipped: 0 }
          const results = Array.isArray(entry.results) ? entry.results : []
          return h('details', { key: entry.id || `${entry.createdAt}-${entry.appId}-${entry.action}`, className: 'sas-history-entry' },
            h('summary', { className: 'sas-history-summary' },
              h('span', { className: 'sas-tag warn' }, actionLabel(t, entry.action)),
              typeof entry.success === 'boolean' ? h('span', { className: `sas-tag ${entry.success ? 'ok' : 'err'}` }, outcomeLabel(t, entry.success ? 'success' : 'failed')) : null,
              h('span', null, entry.appName || `AppID ${entry.appId}`),
              ['unlock', 'lock', 'unlock-all', 'lock-all'].includes(entry.action) || (entry.action === 'restore' && ((summary.succeeded ?? 0) + (summary.failed ?? 0) + (summary.skipped ?? 0) > 0))
                ? h('span', { className: 'sas-tag' }, t('history.summary', { succeeded: summary.succeeded ?? 0, failed: summary.failed ?? 0, skipped: summary.skipped ?? 0 }))
                : null,
              h('span', { className: 'sas-history-time' }, formatTimestamp(entry.createdAt, timeDisplay))),
            h('div', { className: 'sas-history-body' },
              h('div', { className: 'sas-kv' }, h('b', null, `${t('detail.appId', { id: entry.appId })}`)),
              entry.backupFile ? h('div', { className: 'sas-kv' }, h('b', null, t('history.backup')), h('span', null, entry.backupFile)) : null,
              entry.restoredFrom ? h('div', { className: 'sas-kv' }, h('b', null, t('history.restoredFrom')), h('span', null, entry.restoredFrom)) : null,
              entry.readbackMatched === true || entry.readbackMatched === false
                ? h('div', { className: 'sas-kv' }, h('b', null, t('history.readback')), h('span', { className: `sas-tag ${entry.readbackMatched ? 'ok' : 'err'}` }, entry.readbackMatched ? t('history.readbackOk') : t('history.readbackMismatch')))
                : null,
              entry.message ? h('div', { className: 'sas-kv' }, h('b', null, t('history.message')), h('span', null, String(entry.message))) : null,
              entry.engineVersion ? h('div', { className: 'sas-kv' }, h('b', null, t('history.engine')), h('span', null, String(entry.engineVersion))) : null,
              results.length > 0 ? h('div', null,
                h('p', { className: 'sas-modal-section-label' }, t('history.results')),
                h(ResultList, { t, results })) : null))
        }))
      }
      return h(ModalBackdrop, { closeable: true, onClose },
        h('div', { className: 'sas-modal wide', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('history.title'), onKeyDown: trapModalFocus },
          h('div', { className: 'sas-modal-head' },
            h('h2', { className: 'sas-modal-title' }, t('history.title')),
            h('div', { className: 'sas-row' },
              h('button', { type: 'button', className: 'sas-btn small', disabled: state.phase === 'loading', onClick: onReload }, h(IconRefresh), t('history.refresh')),
              h('button', { type: 'button', className: 'sas-icon-btn', autoFocus: true, onClick: onClose, 'aria-label': t('history.close'), title: t('history.close') }, h(IconClose)))),
          h('div', { className: 'sas-modal-body' }, Array.isArray(body) ? h(React.Fragment, null, ...body) : body)))
    }

    function LegalDialog({ t, open, state, tab, onTabChange, onClose, onReload }) {
      if (!open) return null
      const data = state.data && typeof state.data === 'object' ? state.data : {}
      const program = data.program && typeof data.program === 'object' && !Array.isArray(data.program) ? data.program : {}
      const source = data.source && typeof data.source === 'object' && !Array.isArray(data.source) ? data.source : {}
      const documents = data.documents && typeof data.documents === 'object' && !Array.isArray(data.documents) ? data.documents : {}
      const asText = value => (typeof value === 'string' && value.trim() !== '' ? value : '')
      const documentText = value => asText(value) || t('legal.emptyDocument')
      const metaRow = (key, label, value) => {
        const text = asText(value)
        return text ? h('div', { key, className: 'sas-legal-meta-row' }, h('b', null, label), h('span', null, text)) : null
      }
      const tabs = [
        { id: 'summary', label: t('legal.tabSummary'), note: t('legal.summaryNote'), text: documentText(documents.notice) },
        { id: 'gpl', label: t('legal.tabGpl'), note: t('legal.gplNote'), text: documentText(documents.gpl) },
        { id: 'thirdParty', label: t('legal.tabThirdParty'), note: t('legal.thirdPartyNote'), text: documentText(documents.thirdParty) },
      ]
      const active = tabs.find(item => item.id === tab) || tabs[0]
      let body
      if (state.phase === 'error') {
        body = [
          h('p', { key: 'title', className: 'sas-modal-text', role: 'alert' }, h('strong', null, t('legal.errorTitle'))),
          h('p', { key: 'error', className: 'sas-modal-text' }, state.error || t('error.unknown')),
          h('p', { key: 'hint', className: 'sas-modal-note' }, t('legal.errorBody')),
          h('button', { key: 'retry', type: 'button', className: 'sas-btn primary sas-legal-retry', onClick: onReload }, h(IconRefresh), t('legal.retry')),
        ]
      } else if (state.phase !== 'ready') {
        body = h('div', { className: 'sas-modal-center', role: 'status' }, h(LoadingLine, { label: t('legal.loading') }))
      } else {
        const programName = asText(program.name)
        const metaRows = [
          metaRow('version', t('legal.versionLabel'), program.version),
          metaRow('license', t('legal.licenseLabel'), program.license),
          metaRow('copyright', t('legal.copyrightLabel'), program.copyright),
          metaRow('repository', t('legal.repositoryLabel'), source.repository),
          metaRow('tag', t('legal.tagLabel'), source.tag),
          metaRow('engine', t('legal.engineLabel'), source.engine),
          metaRow('engineSource', t('legal.engineSourceLabel'), source.engineSource),
        ].filter(Boolean)
        body = [
          programName || metaRows.length > 0
            ? h('div', { key: 'meta', className: 'sas-legal-meta' },
              programName ? h('div', { className: 'sas-legal-name' }, programName) : null,
              metaRows)
            : null,
          h('div', { key: 'tabs', className: 'sas-seg sas-legal-tabs', role: 'group', 'aria-label': t('legal.tabsLabel') },
            tabs.map(item => h('button', {
              key: item.id, type: 'button',
              className: `sas-seg-btn ${active.id === item.id ? 'active' : ''}`,
              'aria-pressed': active.id === item.id,
              onClick: () => onTabChange(item.id),
            }, item.label))),
          h('div', { key: 'panel', className: 'sas-legal-panel', role: 'region', 'aria-label': active.label },
            h('p', { className: 'sas-modal-note' }, active.note),
            h('pre', { key: active.id, className: 'sas-legal-text', tabIndex: 0, 'aria-label': active.label }, active.text)),
        ]
      }
      return h(ModalBackdrop, { closeable: true, onClose },
        h('div', { className: 'sas-modal wide', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('legal.title'), onKeyDown: trapModalFocus },
          h('div', { className: 'sas-modal-head' },
            h('h2', { className: 'sas-modal-title' }, t('legal.title')),
            h('button', { type: 'button', className: 'sas-icon-btn', autoFocus: true, onClick: onClose, 'aria-label': t('legal.close'), title: t('legal.close') }, h(IconClose))),
          h('div', { className: 'sas-modal-body' }, Array.isArray(body) ? h(React.Fragment, null, ...body) : body),
          h('div', { className: 'sas-modal-foot' },
            h('button', { type: 'button', className: 'sas-btn sas-legal-close', onClick: onClose }, t('legal.close')))))
    }

    function SteamPage({ t }) {
      const [prefs, setPrefs] = useState(loadPrefs)
      const view = prefs.view === 'list' ? 'list' : 'gallery'
      const showArtwork = prefs.artwork !== false
      const timeDisplay = prefs.timeDisplay === 'utc' ? 'utc' : 'local'
      const [settingsOpen, setSettingsOpen] = useState(false)
      const [galleryDetailOpen, setGalleryDetailOpen] = useState(false)
      const [status, setStatus] = useState({ phase: 'loading', data: null })
      const [statusReload, setStatusReload] = useState(0)
      const [apps, setApps] = useState([])
      const [appsPhase, setAppsPhase] = useState('loading')
      const [appsError, setAppsError] = useState(null)
      const [appsReload, setAppsReload] = useState(0)
      const [appsQuery, setAppsQuery] = useState('')
      const [appLimit, setAppLimit] = useState(200)
      const [selectedId, setSelectedId] = useState(null)
      const [achievements, setAchievements] = useState([])
      const [achPhase, setAchPhase] = useState('idle')
      const [achError, setAchError] = useState(null)
      const [achReload, setAchReload] = useState(0)
      const [selectedIds, setSelectedIds] = useState([])
      const [busy, setBusy] = useState(false)
      const [dialog, setDialog] = useState(null)
      const [backupPicker, setBackupPicker] = useState(null)
      const [historyOpen, setHistoryOpen] = useState(false)
      const [historyState, setHistoryState] = useState({ phase: 'idle', entries: [], error: null })
      const [legalOpen, setLegalOpen] = useState(false)
      const [legalTab, setLegalTab] = useState('summary')
      const [legalState, setLegalState] = useState({ phase: 'idle', data: null, error: null })
      const [legalReload, setLegalReload] = useState(0)
      const actionLock = useRef(false)
      const selectedIdRef = useRef(selectedId)
      const pendingTokenRef = useRef(null)

      const updatePrefs = patch => setPrefs(previous => ({ ...previous, ...patch }))

      useEffect(() => {
        try { window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)) } catch {}
      }, [prefs])

      useEffect(() => {
        const onKeyDown = event => {
          if (event.key === 'Tab') {
            const activeModal = document.querySelector('.sas-modal')
            if (activeModal && !activeModal.contains(document.activeElement)) {
              const focusable = Array.from(activeModal.querySelectorAll('button:not([disabled]), input:not([disabled]), summary, [tabindex]:not([tabindex="-1"])'))
                .filter(element => element.offsetParent !== null)
              event.preventDefault()
              if (focusable.length > 0) {
                ;(event.shiftKey ? focusable[focusable.length - 1] : focusable[0]).focus()
              }
            }
            return
          }
          if (event.key !== 'Escape') return
          if (legalOpen) { setLegalOpen(false); return }
          if (dialog) {
            if (dialog.phase !== 'applying' && dialog.phase !== 'danger-checking') {
              pendingTokenRef.current = null
              setDialog(null)
            }
            return
          }
          if (backupPicker) {
            if (backupPicker.workingFile) return
            setBackupPicker(null)
            return
          }
          if (historyOpen) { setHistoryOpen(false); return }
          if (settingsOpen) setSettingsOpen(false)
        }
        window.addEventListener('keydown', onKeyDown, true)
        return () => window.removeEventListener('keydown', onKeyDown, true)
      }, [legalOpen, dialog, backupPicker, historyOpen, settingsOpen])

      useEffect(() => {
        if (!legalOpen) return undefined
        const controller = new AbortController()
        let alive = true
        setLegalState({ phase: 'loading', data: null, error: null })
        requestJson(`${API}/legal`, { signal: controller.signal })
          .then(data => { if (alive) setLegalState({ phase: 'ready', data, error: null }) })
          .catch(error => {
            if (alive && error?.name !== 'AbortError') {
              setLegalState({ phase: 'error', data: null, error: error?.message || t('error.unknown') })
            }
          })
        return () => { alive = false; controller.abort() }
      }, [legalOpen, legalReload])

      useEffect(() => {
        const controller = new AbortController()
        let alive = true
        setStatus({ phase: 'loading', data: null })
        requestJson(`${API}/status`, { signal: controller.signal })
          .then(data => { if (alive) setStatus({ phase: 'ready', data }) })
          .catch(error => { if (alive && error?.name !== 'AbortError') setStatus({ phase: 'error', data: null, error: error.message }) })
        return () => { alive = false; controller.abort() }
      }, [statusReload])

      useEffect(() => {
        const controller = new AbortController()
        let alive = true
        setAppsPhase('loading')
        setAppsError(null)
        setAppLimit(200)
        requestJson(`${API}/apps`, { signal: controller.signal })
          .then(data => {
            if (!alive) return
            const nextApps = Array.isArray(data.apps) ? data.apps : []
            setApps(nextApps)
            setAppsPhase('ready')
            setSelectedId(previous => previous !== null && nextApps.some(app => app.appId === previous) ? previous : null)
          })
          .catch(error => {
            if (!alive || error?.name === 'AbortError') return
            setApps([])
            setAppsPhase('error')
            setAppsError(error?.message || t('error.unknown'))
          })
        return () => { alive = false; controller.abort() }
      }, [appsReload])

      // In list view the detail column is always present, so prefer a useful
      // first selection. Gallery starts with a full-width wall until a card
      // is clicked, which opens its detail panel.
      useEffect(() => {
        if (view !== 'list' || appsPhase !== 'ready' || selectedId !== null || apps.length === 0) return
        const first = apps.slice().sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { sensitivity: 'base' }))[0]
        if (first) setSelectedId(first.appId)
      }, [view, appsPhase, selectedId, apps])

      const selectedApp = useMemo(() => apps.find(app => app.appId === selectedId) ?? null, [apps, selectedId])

      useEffect(() => {
        if (selectedApp === null) {
          setAchievements([])
          setAchPhase('idle')
          setAchError(null)
          return undefined
        }
        const controller = new AbortController()
        let alive = true
        setAchievements([])
        setAchPhase('loading')
        setAchError(null)
        requestJson(`${API}/achievements?appId=${encodeURIComponent(selectedApp.appId)}`, { signal: controller.signal })
          .then(data => {
            if (!alive) return
            setAchievements(Array.isArray(data.achievements) ? data.achievements : [])
            setAchPhase('ready')
          })
          .catch(error => {
            if (!alive || error?.name === 'AbortError') return
            setAchPhase('error')
            setAchError(error?.message || t('error.unknown'))
          })
        return () => { alive = false; controller.abort() }
      }, [selectedApp?.appId, achReload])

      useEffect(() => {
        selectedIdRef.current = selectedId
        setSelectedIds([])
      }, [selectedId])

      useEffect(() => {
        if (achPhase !== 'ready') {
          setSelectedIds(previous => previous.length > 0 ? [] : previous)
          return
        }
        const allowed = new Set(achievements.filter(item => !item.protected).map(item => item.id))
        setSelectedIds(previous => {
          const next = previous.filter(id => allowed.has(id))
          return next.length === previous.length ? previous : next
        })
      }, [achievements, achPhase])

      const filteredApps = useMemo(() => {
        const q = appsQuery.trim().toLowerCase()
        let list = apps
        if (q) list = list.filter(app => String(app.name).toLowerCase().includes(q) || String(app.appId).includes(q))
        return list.slice().sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { sensitivity: 'base' }))
      }, [apps, appsQuery])

      const shownApps = filteredApps.slice(0, appLimit)
      const remainingApps = Math.max(0, filteredApps.length - shownApps.length)
      const engine = status.data
      const engineLabel = status.phase === 'loading'
        ? t('status.engineLoading')
        : engine?.ok && engine.ready
          ? t('common.engineVersion', { version: engine.version })
          : engine?.ok && engine.version
            ? t('common.engineVersion', { version: engine.version })
            : t('status.engineError')
      const connectionKind = appsPhase === 'error' ? 'err' : appsPhase === 'loading' ? 'warn' : 'ok'
      const connectionLabel = appsPhase === 'error' ? t('status.disconnected') : appsPhase === 'loading' ? t('status.connecting') : t('status.connected')

      const retryApps = () => {
        setAppsReload(value => value + 1)
        setStatusReload(value => value + 1)
      }
      const handleViewChange = next => {
        if (next !== 'list' && next !== 'gallery') return
        setPrefs(previous => ({ ...previous, view: next }))
        if (next === 'gallery') setGalleryDetailOpen(false)
      }
      const applyClassic = () => {
        setPrefs(previous => ({ ...previous, view: 'list', artwork: false }))
        setGalleryDetailOpen(false)
        setSettingsOpen(false)
      }
      const resetDefaults = () => {
        setPrefs(previous => ({ ...previous, view: 'gallery', artwork: true }))
        setGalleryDetailOpen(false)
        setSettingsOpen(false)
      }
      const openFromGallery = appId => {
        setSelectedId(appId)
        setGalleryDetailOpen(true)
      }
      const detailVisible = view === 'list' || (galleryDetailOpen && selectedApp !== null)

      const toggleSelect = id => {
        if (busy || dialog || backupPicker || historyOpen || legalOpen) return
        setSelectedIds(previous => previous.includes(id) ? previous.filter(value => value !== id) : [...previous, id])
      }
      const selectIds = ids => {
        if (busy || dialog || backupPicker || historyOpen || legalOpen || !Array.isArray(ids) || ids.length === 0) return
        setSelectedIds(previous => Array.from(new Set([...previous, ...ids])))
      }
      const closeDialog = () => {
        if (busy) return
        pendingTokenRef.current = null
        setDialog(null)
      }
      const openActionConfirm = action => {
        if (!selectedApp || busy || legalOpen || achPhase !== 'ready') return
        const chosen = new Set(selectedIds)
        const wantUnlocked = action === 'unlock'
        const items = achievements
          .filter(item => chosen.has(item.id) && !item.protected && (wantUnlocked ? !item.isAchieved : item.isAchieved))
          .map(item => ({ id: item.id, name: item.name }))
        if (items.length === 0) return
        pendingTokenRef.current = null
        setSettingsOpen(false)
        setDialog({ phase: 'confirm', action, appId: selectedApp.appId, appName: selectedApp.name, items })
      }
      const previewRequiresReview = (items, preview) => {
        if (!preview || !Array.isArray(preview.items)) return true
        if (Array.isArray(preview.skipped) && preview.skipped.length > 0) return true
        const requested = Array.isArray(items) ? items : []
        if (preview.items.length !== requested.length) return true
        const previewIds = new Set(preview.items.map(item => item.id))
        return requested.some(item => !previewIds.has(item.id))
      }
      const applyResult = (base, result) => {
        // On a failed read-back the Host returns an empty list rather than
        // pretending the game has no achievements; keep the last known list
        // and let the result dialog report the read-back failure.
        if (selectedIdRef.current === base.appId && Array.isArray(result.achievements) && result.achievements.length > 0) {
          setAchievements(result.achievements)
          setAchPhase('ready')
        }
        setSelectedIds([])
        setDialog({
          phase: 'result', action: base.action, appId: base.appId, appName: base.appName,
          items: base.items, backup: base.backup ?? result.backup ?? null, result,
        })
      }
      const showApplyError = (base, error) => {
        setDialog({
          phase: 'error', action: base.action, appId: base.appId, appName: base.appName,
          items: base.items, backup: base.backup ?? null,
          error: error?.message || t('error.unknown'),
        })
        setAchReload(value => value + 1)
      }
      const applyConfirmed = async () => {
        const current = dialog
        if (!current || current.phase !== 'confirm' || busy || actionLock.current) return
        actionLock.current = true
        pendingTokenRef.current = null
        setBusy(true)
        const base = { action: current.action, appId: current.appId, appName: current.appName, items: current.items, backup: current.backup ?? null }
        setDialog({ ...current, phase: 'applying', error: null })
        try {
          let confirmation
          if (current.action === 'restore') {
            confirmation = await postJson(`${API}/confirmations`, {
              action: 'restore', appId: current.appId, backupFile: current.backup?.file,
            })
          } else {
            confirmation = await postJson(`${API}/confirmations`, {
              action: current.action, appId: current.appId,
              achievementIds: (current.items || []).map(item => item.id),
            })
          }
          if (!confirmation?.confirmToken) throw new Error(t('error.unknown'))
          if (current.action !== 'restore') {
            const previewCheck = confirmation.preview
            if (!previewCheck || previewCheck.action !== current.action || previewCheck.appId !== current.appId
              || !Array.isArray(previewCheck.items) || !Array.isArray(previewCheck.skipped)) {
              throw new Error(t('error.unknown'))
            }
          }
          if (current.action !== 'restore' && previewRequiresReview(current.items, confirmation.preview)) {
            const preview = confirmation.preview
            pendingTokenRef.current = {
              token: confirmation.confirmToken, action: current.action, appId: current.appId,
              appName: preview?.appName || current.appName, preview,
            }
            setDialog({
              phase: 'review', action: current.action, appId: current.appId,
              appName: preview?.appName || current.appName, preview, changed: true,
            })
            return
          }
          const result = await postJson(`${API}/apply`, { confirmToken: confirmation.confirmToken })
          applyResult(base, result)
        } catch (error) {
          showApplyError(base, error)
        } finally {
          actionLock.current = false
          setBusy(false)
        }
      }
      const openDangerAction = action => {
        if (!selectedApp || busy || legalOpen || achPhase !== 'ready' || actionLock.current) return
        if (action !== 'unlock-all' && action !== 'lock-all') return
        pendingTokenRef.current = null
        setSettingsOpen(false)
        setDialog({
          phase: 'danger-input', action, appId: selectedApp.appId, appName: selectedApp.name,
          expectedPhrase: `${action === 'unlock-all' ? 'UNLOCK' : 'LOCK'} ${selectedApp.appId}`, typed: '',
        })
      }
      const handleDangerInputChange = value => {
        setDialog(previous => previous && previous.phase === 'danger-input'
          ? { ...previous, typed: String(value ?? '').slice(0, 128) }
          : previous)
      }
      const preflightDanger = async () => {
        const current = dialog
        if (!current || current.phase !== 'danger-input' || busy || actionLock.current) return
        const typed = String(current.typed || '').trim()
        if (typed.length === 0 || typed !== current.expectedPhrase) return
        actionLock.current = true
        pendingTokenRef.current = null
        setBusy(true)
        setDialog({ ...current, phase: 'danger-checking' })
        try {
          const confirmation = await postJson(`${API}/confirmations`, {
            action: current.action, appId: current.appId, typedConfirmation: typed,
          })
          if (!confirmation?.confirmToken) throw new Error(t('error.unknown'))
          const preview = confirmation.preview && typeof confirmation.preview === 'object'
            ? confirmation.preview
            : { items: [], skipped: [] }
          pendingTokenRef.current = {
            token: confirmation.confirmToken, action: current.action, appId: current.appId,
            appName: preview.appName || current.appName, preview,
          }
          setDialog({
            phase: 'review', action: current.action, appId: current.appId,
            appName: preview.appName || current.appName, preview, changed: false,
          })
        } catch (error) {
          showApplyError({ action: current.action, appId: current.appId, appName: current.appName, items: [], backup: null }, error)
        } finally {
          actionLock.current = false
          setBusy(false)
        }
      }
      const applyReviewedToken = async () => {
        const pending = pendingTokenRef.current
        const current = dialog
        if (!pending || !current || current.phase !== 'review' || busy || actionLock.current) return
        pendingTokenRef.current = null
        actionLock.current = true
        setBusy(true)
        const base = {
          action: pending.action, appId: pending.appId, appName: pending.appName,
          items: Array.isArray(pending.preview?.items) ? pending.preview.items : [], backup: null,
        }
        setDialog({ ...current, phase: 'applying', error: null })
        try {
          const result = await postJson(`${API}/apply`, { confirmToken: pending.token })
          applyResult(base, result)
        } catch (error) {
          showApplyError(base, error)
        } finally {
          actionLock.current = false
          setBusy(false)
        }
      }
      const handleManualBackup = async () => {
        if (!selectedApp || busy || legalOpen || actionLock.current) return
        actionLock.current = true
        setBusy(true)
        try {
          const data = await postJson(`${API}/backups`, { appId: selectedApp.appId })
          setDialog({
            phase: 'result', action: 'backup', appId: selectedApp.appId, appName: selectedApp.name,
            backup: data.backup ?? null, result: data,
          })
        } catch (error) {
          setDialog({
            phase: 'error', action: 'backup', appId: selectedApp.appId, appName: selectedApp.name,
            error: error?.message || t('error.unknown'),
          })
        } finally {
          actionLock.current = false
          setBusy(false)
        }
      }
      const loadBackupPicker = (appId, appName) => {
        setBackupPicker({ phase: 'loading', appId, appName, items: [], error: null, workingFile: null, notice: null })
        requestJson(`${API}/backups?appId=${encodeURIComponent(appId)}`)
          .then(data => {
            setBackupPicker(previous => previous && previous.appId === appId
              ? { ...previous, phase: 'ready', items: Array.isArray(data.backups) ? data.backups : [], error: null, workingFile: null }
              : previous)
          })
          .catch(error => {
            setBackupPicker(previous => previous && previous.appId === appId
              ? { ...previous, phase: 'error', error: error?.message || t('error.unknown'), workingFile: null }
              : previous)
          })
      }
      const openRestorePicker = () => {
        if (!selectedApp || busy || legalOpen || dialog || historyOpen) return
        setSettingsOpen(false)
        loadBackupPicker(selectedApp.appId, selectedApp.name)
      }
      const closeBackupPicker = () => {
        if (backupPicker && backupPicker.workingFile) return
        setBackupPicker(null)
      }
      const chooseBackup = backup => {
        if (!backupPicker || backupPicker.workingFile || busy) return
        const picker = backupPicker
        pendingTokenRef.current = null
        setBackupPicker(null)
        setDialog({ phase: 'confirm', action: 'restore', appId: picker.appId, appName: picker.appName, backup })
      }
      const handleExportBackup = async item => {
        if (!backupPicker || backupPicker.workingFile || busy) return
        const appId = backupPicker.appId
        setBackupPicker(previous => previous && previous.appId === appId
          ? { ...previous, workingFile: item.file, notice: null }
          : previous)
        try {
          const data = await requestJson(`${API}/backups/content?appId=${encodeURIComponent(appId)}&file=${encodeURIComponent(item.file)}`)
          if (typeof data.content !== 'string') throw new Error(t('error.unknown'))
          downloadTextFile(data.file || item.file, data.content)
          setBackupPicker(previous => previous && previous.appId === appId
            ? { ...previous, workingFile: null, notice: { kind: 'ok', text: t('backup.exported', { file: data.file || item.file }) } }
            : previous)
        } catch (error) {
          setBackupPicker(previous => previous && previous.appId === appId
            ? { ...previous, workingFile: null, notice: { kind: 'error', text: error?.message || t('error.unknown') } }
            : previous)
        }
      }
      const handleImportBackupFile = async event => {
        const input = event?.target
        const file = input?.files && input.files[0]
        if (input) input.value = ''
        if (!file || !backupPicker || backupPicker.workingFile || busy) return
        const appId = backupPicker.appId
        setBackupPicker(previous => previous && previous.appId === appId
          ? { ...previous, workingFile: '__import__', notice: null }
          : previous)
        try {
          if (typeof file.size === 'number' && file.size > 2_000_000) throw new Error(t('backup.importTooLarge'))
          const content = await file.text()
          const data = await postJson(`${API}/backups/import`, { appId, content })
          let listed = null
          try { listed = await requestJson(`${API}/backups?appId=${encodeURIComponent(appId)}`) } catch {}
          const refreshed = listed && Array.isArray(listed.backups) ? listed.backups : null
          const backupFile = data.backup?.file || ''
          setBackupPicker(previous => {
            if (!previous || previous.appId !== appId) return previous
            let items = refreshed
            if (!items) {
              items = data.backup
                ? [data.backup, ...previous.items.filter(existing => existing.file !== data.backup.file)]
                : previous.items
            }
            return {
              ...previous, phase: 'ready', items, error: null, workingFile: null,
              notice: { kind: 'ok', text: t('backup.imported', { file: backupFile }) },
            }
          })
        } catch (error) {
          setBackupPicker(previous => previous && previous.appId === appId
            ? { ...previous, workingFile: null, notice: { kind: 'error', text: error?.message || t('error.unknown') } }
            : previous)
        }
      }
      const loadHistory = () => {
        setHistoryState({ phase: 'loading', entries: [], error: null })
        requestJson(`${API}/history?limit=100`)
          .then(data => setHistoryState({ phase: 'ready', entries: Array.isArray(data.entries) ? data.entries : [], error: null }))
          .catch(error => setHistoryState({ phase: 'error', entries: [], error: error?.message || t('error.unknown') }))
      }
      const openHistory = () => {
        if (busy || legalOpen || dialog || backupPicker || historyOpen) return
        setSettingsOpen(false)
        setHistoryOpen(true)
        loadHistory()
      }
      const openLegal = () => {
        if (busy || legalOpen || dialog || backupPicker || historyOpen) return
        setSettingsOpen(false)
        setLegalTab('summary')
        setLegalState({ phase: 'loading', data: null, error: null })
        setLegalOpen(true)
      }
      const reloadLegal = () => setLegalReload(value => value + 1)

      const libraryHead = h('div', { className: 'sas-card-head' },
        h('div', { className: 'sas-row' },
          h('h2', { className: 'sas-card-title sas-grow' }, t('library.title')),
          h(ViewSwitch, { view, onChange: handleViewChange, t })),
        h('input', { className: 'sas-input', type: 'search', value: appsQuery, placeholder: t('library.search'), 'aria-label': t('library.search'), onChange: event => { setAppsQuery(event.target.value); setAppLimit(200) } }),
        appsPhase === 'ready' ? h('div', { className: 'sas-counts' },
          h('span', null, t('library.matching', { shown: filteredApps.length, total: apps.length }))) : null)

      const loadingBlock = appsPhase === 'loading'
        ? h('div', { className: 'sas-state', role: 'status' }, h(LoadingLine, { label: t('library.loading') }))
        : null
      const emptyBlock = appsPhase === 'ready' && apps.length === 0
        ? h(LibraryState, { icon: h(IconList, { size: 24 }), title: t('library.empty') })
        : null
      const noMatchBlock = appsPhase === 'ready' && apps.length > 0 && filteredApps.length === 0
        ? h(LibraryState, { icon: h(IconList, { size: 24 }), title: t('library.noMatches', { q: appsQuery.trim() }) })
        : null
      const libraryLocked = busy || Boolean(dialog) || Boolean(backupPicker) || historyOpen || legalOpen
      const loadMoreButton = remainingApps > 0
        ? h('button', { type: 'button', className: 'sas-btn sas-load-more', disabled: libraryLocked, onClick: () => setAppLimit(value => value + 200) }, t('library.loadMore', { n: remainingApps }))
        : null

      const listLibrary = h('section', { className: 'sas-card sas-list-card', 'aria-label': t('library.title') },
        libraryHead, loadingBlock, emptyBlock, noMatchBlock,
        appsPhase === 'ready' && shownApps.length > 0 ? h('div', { className: 'sas-list' },
          shownApps.map(app => {
            const selected = app.appId === selectedId
            return h('button', {
              key: app.appId, type: 'button', className: `sas-game ${selected ? 'active' : ''}`, 'aria-pressed': selected, disabled: libraryLocked,
              onClick: () => { setSelectedId(app.appId); setGalleryDetailOpen(false) },
            },
              showArtwork
                ? h('span', { className: 'sas-game-mark art-thumb', 'aria-hidden': true },
                  h('span', { className: 'sas-art-fallback' }, initials(app.name)),
                  h(ArtworkImg, { src: gameCoverUrl(app.appId), fallbackSrc: app.headerUrl, eager: true }))
                : h('span', { className: 'sas-game-mark', 'aria-hidden': true }, initials(app.name)),
              h('span', { className: 'sas-game-main' },
                h('span', { className: 'sas-game-name', title: app.name }, app.name),
                h('span', { className: 'sas-game-meta' },
                  h('span', null, `AppID ${app.appId}${app.developer ? ` · ${app.developer}` : ''}`),
                  app.playtimeMinutes > 0 ? h('span', null, t('detail.playtime', { time: formatDuration(app.playtimeMinutes, t) })) : null)))
          }),
          loadMoreButton) : null)

      const galleryLibrary = h('section', { className: 'sas-card sas-gallery-card', 'aria-label': t('library.title') },
        libraryHead, loadingBlock, emptyBlock, noMatchBlock,
        appsPhase === 'ready' && shownApps.length > 0 ? h('div', { className: 'sas-gallery-scroll' },
          h('div', { className: 'sas-poster-grid' },
            shownApps.map(app => {
              const selected = app.appId === selectedId
              return h('button', {
                key: app.appId, type: 'button', className: `sas-poster-card ${selected ? 'active' : ''}`, 'aria-pressed': selected, disabled: libraryLocked,
                'aria-label': t('gallery.cardAria', { name: app.name }), title: app.name,
                onClick: () => openFromGallery(app.appId),
              },
                h('span', { className: 'sas-poster-art' },
                  h('span', { className: 'sas-art-fallback', 'aria-hidden': true }, initials(app.name)),
                  showArtwork ? h(ArtworkImg, { src: gameCoverUrl(app.appId), fallbackSrc: app.headerUrl, eager: true }) : null),
                h('span', { className: 'sas-poster-name' }, app.name),
                h('span', { className: 'sas-poster-meta' }, `AppID ${app.appId}${app.developer ? ` · ${app.developer}` : ''}`))
            })),
          loadMoreButton) : null)

      const dataDirText = status.phase === 'ready'
        ? (engine?.dataDir || t('settings.dataUnknown'))
        : status.phase === 'loading'
          ? t('settings.dataUnknown')
          : t('status.engineError')
      const settingsPanel = settingsOpen ? h('div', { className: 'sas-settings-pop', role: 'dialog', 'aria-label': t('settings.title') },
        h('div', { className: 'sas-settings-head' },
          h('h2', { className: 'sas-settings-title' }, t('settings.title')),
          h('button', { type: 'button', className: 'sas-icon-btn', onClick: () => setSettingsOpen(false), 'aria-label': t('settings.close'), title: t('settings.close') }, h(IconClose))),
        h('div', { className: 'sas-setting-block' },
          h('div', { className: 'sas-setting-label' }, t('settings.view')),
          h(ViewSwitch, { view, onChange: handleViewChange, t }),
          h('p', { className: 'sas-setting-desc' }, t('settings.viewDesc'))),
        h('div', { className: 'sas-setting-row' },
          h('div', { className: 'sas-grow' },
            h('div', { className: 'sas-setting-label' }, t('settings.artwork')),
            h('p', { className: 'sas-setting-desc' }, t('settings.artworkDesc'))),
          h('label', { className: 'sas-switch' },
            h('input', { type: 'checkbox', role: 'switch', checked: showArtwork, 'aria-label': t('settings.artwork'), onChange: event => updatePrefs({ artwork: event.target.checked }) }),
            h('span', { className: 'sas-switch-ui', 'aria-hidden': true }))),
        h('div', { className: 'sas-settings-actions' },
          h('button', { type: 'button', className: 'sas-btn', onClick: applyClassic }, t('settings.classic')),
          h('button', { type: 'button', className: 'sas-btn', onClick: resetDefaults }, t('settings.reset'))),
        h('p', { className: 'sas-setting-desc', style: { margin: 0 } }, t('settings.persistNote')),
        h('div', { className: 'sas-setting-block sas-setting-divider' },
          h('div', { className: 'sas-setting-label' }, t('settings.timeTitle')),
          h('div', { className: 'sas-seg', role: 'group', 'aria-label': t('settings.timeTitle') },
            ['local', 'utc'].map(mode => h('button', {
              key: mode, type: 'button', className: `sas-seg-btn ${timeDisplay === mode ? 'active' : ''}`, 'aria-pressed': timeDisplay === mode,
              onClick: () => updatePrefs({ timeDisplay: mode }),
            }, t(mode === 'utc' ? 'settings.timeUtc' : 'settings.timeLocal')))),
          h('p', { className: 'sas-setting-desc' }, t('settings.timeDesc'))),
        h('div', { className: 'sas-setting-block sas-setting-divider' },
          h('div', { className: 'sas-setting-label' }, t('settings.statusTitle')),
          h('div', { className: 'sas-setting-status' },
            h('div', { className: 'sas-status-row' }, h('span', null, t('settings.engineStatus')), h('b', null, engineLabel)),
            h('div', { className: 'sas-status-row' }, h('span', null, t('settings.steamStatus')), h('b', null, connectionLabel))),
          h('div', { className: 'sas-setting-block' },
            h('div', { className: 'sas-setting-label' }, t('settings.dataDir')),
            h('code', { className: 'sas-data-path' }, dataDirText),
            h('p', { className: 'sas-setting-desc', style: { margin: 0 } }, t('settings.dataDesc'))),
          h('p', { className: 'sas-setting-desc' }, t('settings.localeNote')),
          h('div', { className: 'sas-setting-actions' },
            h('button', {
              type: 'button', className: 'sas-btn small', disabled: appsPhase === 'loading' || status.phase === 'loading' || busy,
              onClick: retryApps,
            }, h(IconRefresh), t('settings.detect')))),
        h('div', { className: 'sas-setting-block sas-setting-divider' },
          h('div', { className: 'sas-setting-label' }, t('settings.riskTitle')),
          h('p', { className: 'sas-setting-desc', style: { margin: 0 } }, t('settings.riskBody')),
          h('p', { className: 'sas-setting-desc', style: { margin: 0 } }, t('settings.noAutomation')))) : null
      return h('div', { className: 'sas-root' },
        h('style', null, CSS),
        h('header', { className: 'sas-header' },
          h('div', null,
            h('h1', { className: 'sas-title' }, t('page.title')),
            h('p', { className: 'sas-subtitle' }, t('page.subtitle'))),
          h('div', { className: 'sas-header-right' },
            h('span', { className: 'sas-pill accent' }, t('page.badge')),
            h('span', { className: 'sas-pill', title: engineLabel }, h('i', { className: 'sas-dot', 'aria-hidden': true }), engineLabel),
            h(StatusPill, { kind: connectionKind }, connectionLabel),
            h('button', { type: 'button', className: 'sas-btn', onClick: retryApps, disabled: appsPhase === 'loading' || busy || legalOpen }, h(IconRefresh), t('status.refresh')),
            h('button', { type: 'button', className: 'sas-btn', onClick: openHistory, disabled: busy || legalOpen, title: t('history.title') }, h(IconHistory), t('history.button')),
            h('div', { className: 'sas-settings-wrap' },
              h('button', {
                type: 'button', className: 'sas-btn', 'aria-haspopup': 'dialog', 'aria-expanded': settingsOpen, title: t('settings.title'),
                disabled: busy || legalOpen,
                onClick: () => { if (!legalOpen) setSettingsOpen(open => !open) },
              }, h(IconSettings), t('settings.title')),
              settingsPanel))),
        appsPhase === 'error'
          ? h('div', { className: 'sas-card', style: { flex: 1, minHeight: '280px' } },
            h(LibraryState, {
              icon: h(IconList, { size: 24 }), error: true, title: t('library.errorTitle'), text: appsError || t('error.unknown'), detail: t('library.errorHint'),
              action: h('button', { type: 'button', className: 'sas-btn primary', onClick: retryApps }, h(IconRefresh), t('status.retry')),
            }))
          : h('div', { className: `sas-body ${view === 'gallery' ? 'gallery' : 'list'}${view === 'gallery' && detailVisible ? ' with-detail' : ''}` },
            view === 'gallery' ? galleryLibrary : listLibrary,
            detailVisible ? h(AchievementsPanel, {
              t, app: selectedApp, achievements, phase: achPhase, error: achError,
              onRetry: () => setAchReload(value => value + 1), showArtwork,
              closable: view === 'gallery', onClose: () => setGalleryDetailOpen(false),
              selectedIds, onToggleSelect: toggleSelect, onClearSelection: () => setSelectedIds([]), onSelectVisible: selectIds,
              onUnlockSelected: () => openActionConfirm('unlock'), onLockSelected: () => openActionConfirm('lock'),
              onManualBackup: handleManualBackup, onOpenRestore: openRestorePicker, onDangerAction: openDangerAction, busy, timeDisplay,
            }) : null),
        h('footer', { className: 'sas-footer' },
          h('span', { className: 'sas-footer-note' }, t('footer.note')),
          h('button', {
            type: 'button', className: 'sas-btn small sas-legal-open', disabled: busy || legalOpen,
            'aria-haspopup': 'dialog', title: t('legal.title'), onClick: openLegal,
          }, t('legal.open'))),
        h(ActionDialog, {
          t, dialog, timeDisplay, onConfirm: dialog?.phase === 'review' ? applyReviewedToken : applyConfirmed,
          onClose: closeDialog, onDangerInputChange: handleDangerInputChange, onDangerSubmit: preflightDanger,
        }),
        h(BackupPickerDialog, {
          t, picker: backupPicker, timeDisplay, onClose: closeBackupPicker, onChoose: chooseBackup,
          onRetry: () => { if (backupPicker) loadBackupPicker(backupPicker.appId, backupPicker.appName) },
          onExport: handleExportBackup, onImportFile: handleImportBackupFile,
        }),
        h(HistoryDialog, {
          t, open: historyOpen, state: historyState, timeDisplay,
          onClose: () => setHistoryOpen(false), onReload: loadHistory,
        }),
        h(LegalDialog, {
          t, open: legalOpen, state: legalState, tab: legalTab,
          onTabChange: next => { if (next === 'summary' || next === 'gpl' || next === 'thirdParty') setLegalTab(next) },
          onClose: () => setLegalOpen(false), onReload: reloadLegal,
        }))
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const t = ctx.locale.bind(NS)
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'steam-achievement-studio: dictionaries')
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id: SLOT_ID, order: 120, label: () => t('nav.label'),
        }, PanelIcon))
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main', key: SLOT_ID, locale: NS,
        }, SteamPage))
      },
    }
  },
})
