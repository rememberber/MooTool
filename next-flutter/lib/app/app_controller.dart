import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

import 'app_paths.dart';
import 'local_session.dart';
import 'product.dart';
import 'settings.dart';
import 'tool_registry.dart';
import '../core/desktop/desktop_host.dart';
import '../core/desktop/window_policy.dart';
import '../core/update/update_downloader.dart';
import '../core/update/update_models.dart';
import '../core/update/update_service.dart';
import '../core/update/signed_update_service.dart';
import '../core/update/update_install_client.dart';
import '../core/update/update_maintenance.dart';
import '../core/editor/editor_document.dart';
import '../core/editor/find_replace.dart';
import '../core/git/git_service.dart';
import '../core/storage/atomic_file.dart';
import '../core/storage/workspace_lock.dart';
import '../core/storage/document_vault.dart';
import '../core/storage/credential_store.dart';
import '../core/storage/snapshot_backup.dart';
import '../core/storage/vault_mirror.dart';
import '../core/window/session_transfer.dart';
import '../features/hardware/system_info.dart';
import '../features/host/host_session.dart';
import '../features/http/http_client.dart';
import '../features/http/http_models.dart';
import '../features/http/http_session.dart';
import '../features/image/image_library.dart';
import '../features/image/image_process.dart';
import '../features/image/image_job.dart';
import '../features/image/image_tools.dart';
import '../features/json/json_engine.dart';
import '../features/json/json_path.dart';
import '../features/message_board/message_board.dart';
import '../features/quick_note/note_attachments.dart';
import '../features/quick_note/note_frontmatter.dart';
import '../features/quick_note/quick_note_session.dart';
import '../features/quick_note/quick_replace.dart';
import '../features/runtime/runtime_service.dart';
import '../features/runtime/runtime_tools.dart';
import '../features/translation/translation_client.dart';
import '../features/variables/environment_store.dart';
import '../l10n/strings.dart';

const jsonSample = '''
{
  "name": "MooTool Next Flutter",
  "stack": ["Flutter", "Dart"],
  "desktop": {
    "style": "modern desktop workspace",
    "theme": "light"
  }
}
''';

class HistoryRecord {
  HistoryRecord(
      {required this.id,
      required this.toolId,
      required this.title,
      required this.input,
      required this.output,
      DateTime? at})
      : at = at ?? DateTime.now();

  final String id;
  final String toolId;
  final String title;
  final String input;
  final String output;
  final DateTime at;

  Map<String, Object?> toJson() => {
        'id': id,
        'toolId': toolId,
        'title': title,
        'input': input,
        'output': output,
        'at': at.toIso8601String(),
      };

  factory HistoryRecord.fromJson(Map<String, Object?> json) => HistoryRecord(
        id: json['id'] as String,
        toolId: json['toolId'] as String,
        title: json['title'] as String? ?? '',
        input: json['input'] as String? ?? '',
        output: json['output'] as String? ?? '',
        at: DateTime.tryParse(json['at'] as String? ?? '') ?? DateTime.now(),
      );
}

class JsonSession {
  JsonSession()
      : document = EditorDocument(id: 'json-draft', text: jsonSample),
        formatOptions = const JsonFormatOptions();

  EditorDocument document;
  JsonFormatOptions formatOptions;
  bool wrap = true;
  bool inspectorOpen = true;
  bool vaultOpen = false;
  bool findOpen = false;
  bool historyOpen = false;
  bool pathPickerOpen = false;
  bool gitOpen = false;
  String findQuery = '';
  String replaceText = '';
  FindReplaceOptions findOptions = const FindReplaceOptions();
  String jsonPath = r'$';
  String className = 'Root';
  String notice = '';
  String conversionInput = '';
  String outputTitle = '';
  String outputBody = '';
  String? previewSource;
  String? previewDocumentId;
  int? previewRevision;
  double vaultWidth = 220;
  double inspectorWidth = 280;
  String? documentId;

  Map<String, Object?> toJson() => {
        'text': document.text,
        'selectionStart': document.selectionStart,
        'selectionEnd': document.selectionEnd,
        'scrollX': document.scrollX,
        'scrollY': document.scrollY,
        'revision': document.revision,
        'savedRevision': document.savedRevision,
        'formatOptions': formatOptions.toJson(),
        'wrap': wrap,
        'inspectorOpen': inspectorOpen,
        'vaultOpen': vaultOpen,
        'findOpen': findOpen,
        'jsonPath': jsonPath,
        'className': className,
        'notice': notice,
        'vaultWidth': vaultWidth,
        'inspectorWidth': inspectorWidth,
        'documentId': documentId,
        'findQuery': findQuery,
        'replaceText': replaceText,
        'findOptions': findOptions.toJson(),
      };

  void restore(Map<String, Object?> json) {
    document =
        EditorDocument(id: json['documentId'] as String? ?? 'json-draft');
    document.apply(json['text'] as String? ?? jsonSample,
        selectionStart: json['selectionStart'] as int? ?? 0,
        selectionEnd: json['selectionEnd'] as int? ?? 0,
        recordUndo: false);
    document.scrollX = (json['scrollX'] as num?)?.toDouble() ?? 0;
    document.scrollY = (json['scrollY'] as num?)?.toDouble() ?? 0;
    final persistedRevision = json['revision'] as int?;
    if (persistedRevision != null && persistedRevision >= 0) {
      document.revision = persistedRevision;
      document.savedRevision =
          (json['savedRevision'] as int? ?? persistedRevision)
              .clamp(0, persistedRevision);
    } else {
      document.markSaved();
    }
    formatOptions = JsonFormatOptions.fromJson(
        Map<String, Object?>.from(json['formatOptions'] as Map? ?? {}));
    wrap = json['wrap'] as bool? ?? true;
    inspectorOpen = json['inspectorOpen'] as bool? ?? true;
    vaultOpen = json['vaultOpen'] as bool? ?? false;
    findOpen = json['findOpen'] as bool? ?? false;
    jsonPath = json['jsonPath'] as String? ?? r'$';
    className = json['className'] as String? ?? 'Root';
    notice = json['notice'] as String? ?? '';
    vaultWidth = (json['vaultWidth'] as num?)?.toDouble() ?? 220;
    inspectorWidth = (json['inspectorWidth'] as num?)?.toDouble() ?? 280;
    documentId = json['documentId'] as String?;
    findQuery = json['findQuery'] as String? ?? '';
    replaceText = json['replaceText'] as String? ?? '';
    findOptions = FindReplaceOptions.fromJson(
        Map<String, Object?>.from(json['findOptions'] as Map? ?? {}));
    outputTitle = '';
    outputBody = '';
    previewSource = null;
    previewDocumentId = null;
    previewRevision = null;
    findOptions = FindReplaceOptions.fromJson(
        Map<String, Object?>.from(json['findOptions'] as Map? ?? {}));
  }
}

class _DetachedLease {
  _DetachedLease(this.id, this.token, this.document, this.documentId)
      : initialRevision = document.revision,
        expectedRevision = document.revision;
  final String id, token;
  final EditorDocument document;
  final String? documentId;
  final int initialRevision;
  int expectedRevision, sequence = 0;
  bool ready = false, ending = false;
  Timer? startupTimer;
}

class AppController extends ChangeNotifier {
  AppController(this.paths,
      {DesktopHost? desktopHost,
      UpdateService? updateService,
      CredentialStore? credentialStore,
      TranslationClient? translationClient,
      this.guardSingleWriter = false,
      this.automaticUpdateChecks = false,
      this.updateTrialMode = false})
      : translationClient = translationClient ?? TranslationClient(),
        credentials = credentialStore ?? UnavailableCredentialStore(),
        desktopHost = desktopHost ?? ChannelDesktopHost(),
        updateService = updateService ?? SignedUpdateService(paths) {
    this.desktopHost.onDetachedEvent = _receiveDetached;
    this.desktopHost.onCloseRequested = () {
      if (updateTrialMode) {
        exit(4);
      }
      if (updateRestartBusy) {
        cancelUpdateRestart();
        return;
      }
      unawaited(handleNativeCloseRequested());
    };
    this.desktopHost.onTrayAction = (action) {
      if (updateTrialMode) {
        if (action == "quit") exit(4);
        return;
      }
      if (updateRestartBusy) {
        if (action == "quit") cancelUpdateRestart();
        return;
      }
      if (action == 'screenshot') {
        unawaited(captureScreenshotToLibrary());
      } else if (action == 'quit') {
        unawaited(confirmClose(CloseDecision.quit));
      } else if (action == 'color') {
        openTool('colorBoard');
        unawaited(pickScreenColorInto('colorBoard'));
      }
    };
  }

  final AppPaths paths;
  final CredentialStore credentials;
  String? _proxyCredentialIdentity;
  String credentialNotice = '';
  String? _httpCredentialOrigin, _httpCredentialAlias, _httpAuthorization;
  String get boundHttpAlias => _httpCredentialAlias ?? '';
  String get boundHttpOrigin => _httpCredentialOrigin ?? '';
  bool legacyCredentialsPresent = false;
  final DesktopHost desktopHost;
  final UpdateService updateService;
  DesktopCapabilities desktopCaps = DesktopCapabilities();
  bool closePrompt = false;
  String? lastBackupPath;
  String dataNotice = '';
  final GitService git = GitService();
  final SessionCoordinator coordinator = SessionCoordinator();
  AppSettings settings = AppSettings();
  String activeToolId = 'mootool';
  List<String> recentToolIds = [];
  bool sidebarCollapsed = false;
  bool searchOpen = false;
  String? settingsCategory;
  bool groupManagerOpen = false;
  String searchQuery = '';
  String toast = '';
  String? storeError;
  final bool guardSingleWriter;

  /// Only the normal installed app launch opts in. Isolated previews and
  /// directly constructed controllers must not access the real update feed.
  final bool automaticUpdateChecks;
  bool updateTrialMode;
  String? _trialPreviousTool;
  WorkspaceLock? _workspaceLock;
  Timer? _updateMaintenanceTimer;
  bool _maintenanceFault = false;
  bool _maintenanceRunning = false;
  final Set<String> _composingEditors = {};
  void setEditorComposing(String id, bool composing) {
    if (composing) {
      _composingEditors.add(id);
    } else {
      _composingEditors.remove(id);
    }
  }

  final Set<String> detachedToolIds = {};
  final Map<String, _DetachedLease> _detachedLeases = {};
  static const _detachedLimit = 2 * 1024 * 1024;
  bool canDetach(String id) =>
      desktopCaps.detachedEditors && ['json', 'quickNote'].contains(id);
  final Map<String, EditorDocument> drafts = {};
  final Map<String, LocalSession> locals = {};
  final List<FavoriteRecord> favorites = [];
  final JsonSession json = JsonSession();
  // In-memory undo for the most recently visited documents; persisted content
  // and view metadata live in each vault record, never in another document.
  final Map<String, EditorDocument> _jsonEditors = {};
  final QuickNoteSession note = QuickNoteSession();
  final HttpSession http = HttpSession();
  final HttpSender httpSender = HttpSender();
  final HostSession host = HostSession();
  final RuntimeSession runtime = RuntimeSession();
  final TranslationSession translation = TranslationSession();
  final TranslationClient translationClient;
  final Map<String, Object?> _privateLegacy = {};
  static bool _privateTool(String id) => [
        'net',
        'hardware',
        'variables',
        'translation',
        'java',
        'pdf',
        'qrCode',
        'image',
        'regex',
        'crypto',
        'protobuf'
      ].contains(id.split(':').first);
  bool get hasPrivateLegacy =>
      _privateLegacy.isNotEmpty || translation.hasLegacy || runtime.hasLegacy;
  String exportPrivateLegacy() => const JsonEncoder.withIndent('  ').convert({
        'legacy': _privateLegacy,
        if (translation.hasLegacy)
          'translation': jsonDecode(translation.exportLegacy()),
        if (runtime.hasLegacy) 'runtime': runtime.legacy,
      });
  late final EnvironmentStore environmentStore =
      EnvironmentStore(File('${paths.dataRoot.path}/environment/user.json'));
  late final RuntimeExecutionService runtimeService =
      RuntimeExecutionService(Directory('${paths.cacheRoot.path}/runtime'));
  List<EnvironmentEntry> environmentProcess = [];
  List<EnvironmentEntry> environmentRuntime = [];
  List<EnvironmentEntry> environmentUser = [];
  HardwareSnapshot? hardwareSnapshot;
  bool hardwareBusy = false;
  int _hardwareGeneration = 0;
  final MessageBoardSession messageBoard = MessageBoardSession();
  late final ImageLibrary imageLibrary = ImageLibrary(paths.imagesDir);
  List<ImageAssetSummary> imageAssets = [];
  final Set<String> imageSelected = {};
  String? imageCurrentName;
  ImageAsset? imageCurrent;
  bool imageListVisible = true;
  bool imageFit = true;
  String imagePanel = '';
  String imageNotice = '';
  String imageBase64Draft = '';
  String imageBase64Result = '';
  bool imageBusy = false;
  bool _imageCancelled = false;
  int imageDone = 0, imageTotal = 0;
  int _imageSelectionGeneration = 0;
  bool _imageRefreshing = false;
  ImageJob? _imageWorker;
  final List<PreparedImageVariant> imagePrepared = [];

  String imageRenameDraft = '';
  Uint8List? screenshotDraft;
  int screenshotCropLeft = 0;
  int screenshotCropTop = 0;
  int screenshotCropWidth = 0;
  int screenshotCropHeight = 0;
  late final VaultMirror mirror = VaultMirror(paths);
  late final NoteAttachmentStore attachments =
      NoteAttachmentStore(paths.noteVaultDir);
  DocumentVault vault = DocumentVault();
  VaultPreferences jsonVaultPrefs = VaultPreferences();
  VaultPreferences noteVaultPrefs = VaultPreferences();
  final List<HistoryRecord> histories = [];
  Timer? _saveTimer;
  bool _pauseAutosave = false;
  bool _closed = false;
  Future<void> _writeQueue = Future.value();
  UpdateCheckResult? updateResult;
  UpdateDownloadStatus updateDownloadStatus = UpdateDownloadStatus.idle;
  String updateNotice = '';
  double updatePercent = 0;
  String? updateLocalPath;
  UpdateDownloader? _updateDownloader;
  UpdateBytesFetcher? updateBytesFetcher;
  Future<bool> Function(String path)? updateOpener;

  L10n get l10n => L10n(settings.language);
  String t(String key, [Map<String, String>? params]) => l10n.t(key, params);
  JsonEngine get jsonEngine => JsonEngine(t);
  JsonPathQuery get jsonPath => JsonPathQuery(t);
  bool get settingsOpen => settingsCategory != null;
  bool get overlayOpen => searchOpen || settingsOpen || groupManagerOpen;

  void refresh() => notifyListeners();

  Future<void> load() async {
    if (_detachedLeases.isNotEmpty) return;
    if (guardSingleWriter && _workspaceLock == null) {
      // Read only the product marker/path before creating any lock in a
      // possibly foreign workspace. Acquire both locks before hydrating or
      // creating/modifying application directory contents.
      await paths.verifyIsolation();
      final lock = await WorkspaceLock.acquire(paths.dataRoot);
      try {
        await lock.root.create(recursive: false);
        await lock.lockLegacy();
        await paths.verifyIsolation();
        if (!updateTrialMode &&
            trustedUpdatesConfigured &&
            await UpdateMaintenance.applies(paths)) {
          await UpdateMaintenance.check(paths);
        }
        await paths.ensure();
        _workspaceLock = lock;
        await _hydrateFromDisk(createProduct: true, launch: true);
        await _startMaintenanceTimer();
      } catch (_) {
        _workspaceLock = null;
        await lock.close();
        rethrow;
      }
    } else {
      await paths.verifyIsolation();
      await paths.ensure();
      await _hydrateFromDisk(createProduct: true, launch: true);
    }
  }

  Future<void> _hydrateFromDisk(
      {bool createProduct = false, bool launch = false}) async {
    storeError = null;
    if (createProduct && !await paths.productFile.exists()) {
      await writeAtomicJson(paths.productFile, {
        'productId': Product.id,
        'schemaVersion': Product.schemaVersion,
        'createdAt': DateTime.now().toUtc().toIso8601String(),
      });
    }
    try {
      final settingsJson = await readJsonObject(paths.settingsFile);
      _proxyCredentialIdentity = null;
      _httpCredentialOrigin = null;
      _httpCredentialAlias = null;
      _httpAuthorization = null;
      if (settingsJson != null) {
        final legacy = {
          if (settingsJson['gitToken'] is String &&
              (settingsJson['gitToken'] as String).isNotEmpty)
            'gitToken': settingsJson['gitToken'],
          if (settingsJson['proxyPassword'] is String &&
              (settingsJson['proxyPassword'] as String).isNotEmpty)
            'proxyPassword': settingsJson['proxyPassword'],
        };
        settingsJson.remove('gitToken');
        settingsJson.remove('proxyPassword');
        settings = AppSettings.fromJson(settingsJson);
        if (legacy.isNotEmpty) {
          if (updateTrialMode)
            throw StateError("Legacy credentials require manual update");
          // Preserve legacy embedded secrets privately before removing the
          // active fields. Never read them back on startup or send them.
          final dir =
              await paths.migrationsDir.createTemp('legacy-credentials-');
          final frozen = File('${dir.path}/secrets.json');
          await writeAtomicJson(frozen, legacy);
          await writeAtomicJson(paths.settingsFile, settings.toJson());
          legacyCredentialsPresent = true;
        }
      }
      settings.gitToken = '';
      settings.proxyPassword = '';
      legacyCredentialsPresent =
          legacyCredentialsPresent || await paths.secretsFile.exists();
    } on CorruptStoreException catch (error) {
      storeError = error.toString();
      _pauseAutosave = true;
    }
    try {
      final workspace = await readJsonObject(paths.workspaceFile);
      if (workspace != null) {
        _restoreWorkspace(workspace);
        try {
          await mirror.adoptKnown({
            for (final file in vault.documents)
              if (file.toolId == 'quickNote')
                'vaults/quick-note/${file.id}.md': _notePacked(file)
              else if (file.toolId == 'json')
                'vaults/json/files/${file.id}.json': file.content
          });
        } catch (error) {
          dataNotice = error.toString();
        }
      }
    } on CorruptStoreException catch (error) {
      storeError = error.toString();
      _pauseAutosave = true;
    }
    detachedToolIds.clear();
    coordinator.claim('json');
    coordinator.claim('quickNote');
    if (updateTrialMode) {
      if (storeError != null)
        throw StateError("Trial workspace could not load");
      _trialPreviousTool = activeToolId;
      activeToolId = 'mootool';
      notifyListeners();
      return;
    }
    await applyDesktopPolicy(launch: launch);
    if (launch &&
        automaticUpdateChecks &&
        settings.autoCheckUpdates &&
        updateService.trustedChannelConfigured) {
      unawaited(checkForUpdates(quiet: true));
    }
    notifyListeners();
  }

  Future<void> completeUpdateTrial() async {
    if (!updateTrialMode) return;
    activeToolId = _trialPreviousTool ?? 'mootool';
    _trialPreviousTool = null;
    updateTrialMode = false;
    await applyDesktopPolicy(launch: true);
    await _startMaintenanceTimer();
    notifyListeners();
  }

  Future<void> _startMaintenanceTimer() async {
    if (updateTrialMode ||
        !guardSingleWriter ||
        !trustedUpdatesConfigured ||
        !await UpdateMaintenance.applies(paths)) return;
    _updateMaintenanceTimer?.cancel();
    _updateMaintenanceTimer = Timer.periodic(const Duration(days: 1), (_) {
      unawaited(_runUpdateMaintenance());
    });
  }

  Future<void> _runUpdateMaintenance() async {
    if (_closed ||
        updateTrialMode ||
        updateRestartBusy ||
        _maintenanceRunning ||
        !restartTasksIdle) return;
    _maintenanceRunning = true;
    try {
      await UpdateMaintenance.check(paths);
    } on UpdateRecoveryRequired catch (e) {
      _maintenanceFault = true;
      _pauseAutosave = true;
      storeError = e.toString();
      if (!_closed) notifyListeners();
    } finally {
      _maintenanceRunning = false;
      if (!_closed) notifyListeners();
    }
  }

  void _restoreWorkspace(Map<String, Object?> workspace) {
    _privateLegacy.clear();
    if (workspace['privateLegacy'] is Map)
      _privateLegacy
          .addAll(Map<String, Object?>.from(workspace['privateLegacy'] as Map));
    _jsonEditors.clear();
    drafts.clear();
    locals.clear();
    favorites.clear();
    vault = DocumentVault();
    jsonVaultPrefs = VaultPreferences();
    noteVaultPrefs = VaultPreferences();
    activeToolId = workspace['activeToolId'] as String? ?? 'mootool';
    recentToolIds = [...?workspace['recentToolIds'] as List?];
    sidebarCollapsed = workspace['sidebarCollapsed'] as bool? ?? false;
    json.restore(Map<String, Object?>.from(
        workspace['json'] is Map ? workspace['json'] as Map : {}));
    note.restore(Map<String, Object?>.from(
        workspace['note'] is Map ? workspace['note'] as Map : {}));
    note.document.resetHistory();
    cancelHttp();
    http.restore(Map<String, Object?>.from(
        workspace['http'] is Map ? workspace['http'] as Map : const {}));
    if (workspace['host'] is Map)
      host.restore(Map<String, Object?>.from(workspace['host'] as Map));
    if (runtime.requestId.isNotEmpty)
      unawaited(runtimeService.cancel(runtime.requestId));
    runtime.restore(Map<String, Object?>.from(
        workspace['runtime'] is Map ? workspace['runtime'] as Map : const {}));
    translationClient.cancel(translation.requestId);
    translation.restore(Map<String, Object?>.from(
        workspace['translation'] is Map
            ? workspace['translation'] as Map
            : const {}));
    if (workspace['messageBoard'] is Map)
      messageBoard
          .restore(Map<String, Object?>.from(workspace['messageBoard'] as Map));
    if (workspace['pdf'] is Map) {
      final old = Map<String, Object?>.from(workspace['pdf'] as Map);
      if (old.isNotEmpty) {
        final previous = _privateLegacy['pdf'];
        if (previous == null) {
          _privateLegacy['pdf'] = old;
        } else if (jsonEncode(previous) != jsonEncode(old)) {
          _privateLegacy['pdf'] = {'previous': previous, 'imported': old};
        }
      }
    }
    if (workspace['vault'] is Map)
      vault = DocumentVault.fromJson(
          Map<String, Object?>.from(workspace['vault'] as Map));
    if (workspace['jsonVaultPrefs'] is Map)
      jsonVaultPrefs = VaultPreferences.fromJson(
          Map<String, Object?>.from(workspace['jsonVaultPrefs'] as Map));
    if (workspace['noteVaultPrefs'] is Map)
      noteVaultPrefs = VaultPreferences.fromJson(
          Map<String, Object?>.from(workspace['noteVaultPrefs'] as Map));
    histories
      ..clear()
      ..addAll([
        for (final item in workspace['histories'] as List? ?? const [])
          if (item is Map &&
              item['toolId'] != 'http' &&
              !_privateTool('${item['toolId']}'))
            HistoryRecord.fromJson(Map<String, Object?>.from(item)),
      ]);
    http.preserveLegacyHistory((workspace['histories'] as List? ?? const [])
        .where((item) => item is Map && item['toolId'] == 'http'));
    final privateHistory = (workspace['histories'] as List? ?? const [])
        .where((item) => item is Map && _privateTool('${item['toolId']}'))
        .toList();
    if (privateHistory.isNotEmpty)
      _privateLegacy['histories'] = [
        if (_privateLegacy['histories'] is List)
          ..._privateLegacy['histories'] as List,
        ...privateHistory
      ];
    drafts.removeWhere((id, _) => _privateTool(id));
    locals.removeWhere((id, _) => _privateTool(id));
    if (workspace['drafts'] is Map) {
      final raw = Map<String, Object?>.from(workspace['drafts'] as Map);
      raw.forEach((id, value) {
        if (_privateTool(id)) {
          final old = _privateLegacy['drafts'];
          _privateLegacy['drafts'] = {
            if (old is Map) ...old,
            if (old != null && old is! Map) 'unparsed': old,
            id: value
          };
          return;
        }
        if (value is Map) {
          drafts[id] =
              EditorDocument(id: id, text: value['text'] as String? ?? '');
        }
      });
    }
    if (workspace['locals'] is Map) {
      final raw = Map<String, Object?>.from(workspace['locals'] as Map);
      raw.forEach((id, value) {
        if (_privateTool(id)) {
          final old = _privateLegacy['locals'];
          _privateLegacy['locals'] = {
            if (old is Map) ...old,
            if (old != null && old is! Map) 'unparsed': old,
            id: value
          };
          return;
        }
        if (value is Map) {
          locals[id] = LocalSession.fromJson(Map<String, Object?>.from(value));
        }
      });
    }
    if (workspace['favorites'] is List) {
      final frozen = (workspace['favorites'] as List)
          .where((item) =>
              item is Map &&
              ['regex', 'crypto', 'protobuf'].contains(item['toolId']) &&
              !(item['toolId'] == 'regex' && item['name'] == item['value']))
          .toList();
      if (frozen.isNotEmpty)
        _privateLegacy['favorites'] = [
          if (_privateLegacy['favorites'] is List)
            ..._privateLegacy['favorites'] as List,
          ...frozen
        ];
      favorites
        ..clear()
        ..addAll([
          for (final item in workspace['favorites'] as List)
            if (item is Map && !frozen.contains(item))
              FavoriteRecord.fromJson(Map<String, Object?>.from(item)),
        ]);
    }
    detachedToolIds.clear();
  }

  Map<String, Object?> _workspaceJson() => {
        'schemaVersion': Product.schemaVersion,
        'productId': Product.id,
        'activeToolId': activeToolId,
        'recentToolIds': recentToolIds,
        'sidebarCollapsed': sidebarCollapsed,
        'json': json.toJson(),
        'note': note.toJson(),
        'http': http.toJson(),
        'host': host.toJson(),
        'runtime': runtime.toJson(),
        'translation': translation.toJson(),
        'messageBoard': messageBoard.toJson(),
        'vault': vault.toJson(),
        'jsonVaultPrefs': jsonVaultPrefs.toJson(),
        'noteVaultPrefs': noteVaultPrefs.toJson(),
        if (_privateLegacy.isNotEmpty) 'privateLegacy': _privateLegacy,
        'histories': [
          for (final item in histories.take(100))
            if (!_privateTool(item.toolId)) item.toJson()
        ],
        'drafts': {
          for (final entry in drafts.entries)
            if (!_privateTool(entry.key)) entry.key: {'text': entry.value.text},
        },
        'locals': {
          for (final entry in locals.entries)
            if (!_privateTool(entry.key)) entry.key: entry.value.toJson(),
        },
        'favorites': [for (final item in favorites) item.toJson()],
        'detachedToolIds': detachedToolIds.toList(),
      };

  void scheduleSave() {
    if (_closed || _pauseAutosave || updateTrialMode || updateRestartBusy)
      return;
    _saveTimer?.cancel();
    _saveTimer = Timer(const Duration(milliseconds: 400), () {
      unawaited(persist());
    });
  }

  Future<void> persist() {
    _saveTimer?.cancel();
    _saveTimer = null;
    if (_pauseAutosave || updateTrialMode) return Future.value();
    final run = _writeQueue.catchError((_) {}).then((_) => _persistNow());
    _writeQueue = run.then((_) {
      if (storeError != null) {
        storeError = null;
        if (!_closed) notifyListeners();
      }
    }, onError: (Object error) {
      storeError = error.toString();
      if (!_closed) notifyListeners();
    });
    return run;
  }

  Future<void> retryPersist() async {
    if (_maintenanceFault) {
      dataNotice = _windowText(
          "请先退出并完成更新恢复。",
          "Close the app and complete update recovery before saving.",
          "終了して更新の復元を完了してから保存してください。");
      notifyListeners();
      return;
    }
    storeError = null;
    _pauseAutosave = false;
    try {
      await persist();
    } catch (error) {
      storeError = error.toString();
    }
    notifyListeners();
  }

  Future<void> _persistNow() async {
    if (_pauseAutosave) return;
    _syncSessionsIntoVault();
    // Capture a coherent snapshot before the first await. Edits/switches while
    // the files are being written must not be marked as saved by this write.
    final jsonEditor = json.document, noteEditor = note.document;
    final jsonRevision = jsonEditor.revision,
        noteRevision = noteEditor.revision;
    final workspace = _workspaceJson();
    (workspace['json'] as Map)['savedRevision'] = jsonRevision;
    (workspace['note'] as Map)['savedRevision'] = noteRevision;
    final workspaceBytes =
        const JsonEncoder.withIndent('  ').convert(workspace);
    final settingsBytes =
        const JsonEncoder.withIndent('  ').convert(settings.toJson());
    final activeNote = _document(note.documentId);
    final noteSnapshot = activeNote == null
        ? null
        : VaultDocument.fromJson(Map<String, Object?>.from(
            jsonDecode(jsonEncode(activeNote.toJson())) as Map));
    await writeAtomicFile(paths.settingsFile, settingsBytes);
    await writeAtomicFile(paths.workspaceFile, workspaceBytes);
    if (noteSnapshot != null) await _writeNoteFile(noteSnapshot);
    if (identical(json.document, jsonEditor) &&
        jsonEditor.revision == jsonRevision) jsonEditor.markSaved();
    if (identical(note.document, noteEditor) &&
        noteEditor.revision == noteRevision) noteEditor.markSaved();
  }

  void _syncSessionsIntoVault() {
    if (json.documentId != null) {
      final file = _document(json.documentId);
      if (file != null && file.toolId == 'json')
        _saveJsonState(file, markSaved: false);
    }
    if (note.documentId != null) {
      final file = _document(note.documentId);
      if (file != null && file.toolId == 'quickNote') {
        if (file.content != note.document.text) file.modified = DateTime.now();
        file.content = note.document.text;
        file.metadata.addAll(note.metadata.toJson());
      }
    }
  }

  VaultDocument? _document(String? id) {
    if (id == null) return null;
    for (final item in vault.documents) {
      if (item.id == id) return item;
    }
    return null;
  }

  void openTool(String id) {
    if (updateRestartBusy || updateTrialMode) return;
    if (!isToolId(id)) return;
    settingsCategory = null;
    searchOpen = false;
    groupManagerOpen = false;
    if (activeToolId == 'image' && id != 'image') {
      cancelImageTask();
      imagePrepared.clear();
      imageBase64Result = '';
      imageBase64Draft = '';
      screenshotDraft = null;
      if (imagePanel == 'screenshot' || imagePanel == 'base64') imagePanel = '';
    }
    if (activeToolId != id &&
        ['regex', 'crypto', 'protobuf'].contains(activeToolId)) {
      locals.remove(activeToolId);
      drafts.remove(activeToolId);
    }
    activeToolId = id;
    if (id != 'mootool') {
      recentToolIds =
          [id, ...recentToolIds.where((item) => item != id)].take(5).toList();
    }
    if (id != 'messageBoard' && messageBoard.presenting) {
      unawaited(setMessageBoardPresenting(false));
    }
    if (id == 'image' && imageAssets.isEmpty) {
      unawaited(refreshImages());
    }
    scheduleSave();
    notifyListeners();
  }

  void setLanguage(AppLanguage language) {
    settings.language = language;
    scheduleSave();
    notifyListeners();
  }

  void setTheme(ThemePreference theme) {
    settings.theme = theme;
    scheduleSave();
    notifyListeners();
  }

  void setNavigationStyle(NavigationStyle style) {
    settings.navigationStyle = style;
    scheduleSave();
    notifyListeners();
  }

  void toggleSidebar() {
    sidebarCollapsed = !sidebarCollapsed;
    scheduleSave();
    notifyListeners();
  }

  void openSearch() {
    if (updateRestartBusy || updateTrialMode) return;
    searchOpen = true;
    notifyListeners();
  }

  void closeOverlays() {
    if (updateRestartBusy || updateTrialMode) return;
    if (messageBoard.presenting) {
      unawaited(setMessageBoardPresenting(false));
      return;
    }
    searchOpen = false;
    settingsCategory = null;
    groupManagerOpen = false;
    notifyListeners();
  }

  void openSettings([String category = 'general']) {
    if (updateRestartBusy || updateTrialMode) return;
    if (['regex', 'crypto', 'protobuf'].contains(activeToolId)) {
      locals.remove(activeToolId);
      drafts.remove(activeToolId);
    }
    settingsCategory = category;
    searchOpen = false;
    notifyListeners();
  }

  EditorDocument draftFor(String toolId) => drafts.putIfAbsent(
      toolId, () => EditorDocument(id: toolId, text: localFor(toolId).left));

  LocalSession localFor(String toolId) =>
      locals.putIfAbsent(toolId, () => LocalSession(tab: _defaultTab(toolId)));

  String _defaultTab(String toolId) => switch (toolId) {
        'encode' => 'unicode',
        'crypto' => 'symmetric',
        'calculator' => 'expr',
        'reformat' => 'nginx',
        'qrCode' => 'generate',
        'protobuf' => 'json',
        'ymlProperties' => 'properties',
        'colorBoard' => 'hex',
        'net' => 'ipv4',
        'variables' => 'process',
        'hardware' => 'system',
        'pdf' => 'split',
        'image' => 'library',
        _ => '',
      };

  void setLocalTab(String toolId, String tab) {
    final session = localFor(toolId);
    if (['encode', 'protobuf'].contains(toolId) && session.tab.isNotEmpty) {
      session.pairs[session.tab] = {
        'left': session.left,
        'right': session.right
      };
    }
    session.tab = tab;
    if (['encode', 'protobuf'].contains(toolId)) {
      final pair = session.pairs[tab];
      session.left = pair?['left'] ?? session.left;
      session.right = pair?['right'] ?? '';
    }
    scheduleSave();
    notifyListeners();
  }

  void runLocal(String toolId, void Function(LocalSession session) action) {
    final session = localFor(toolId);
    try {
      action(session);
      session.notice = '';
    } catch (error) {
      session.notice = error.toString().replaceFirst('FormatException: ', '');
    }
    draftFor(toolId).apply(session.left, recordUndo: false);
    scheduleSave();
    notifyListeners();
  }

  void recordToolHistory(
      {required String toolId,
      required String title,
      required String input,
      required String output}) {
    if (_privateTool(toolId) || toolId == 'http') return;
    histories.insert(
        0,
        HistoryRecord(
            id: 'h-${DateTime.now().microsecondsSinceEpoch}',
            toolId: toolId,
            title: title,
            input: input,
            output: output));
    if (histories.length > 200) histories.removeRange(200, histories.length);
  }

  Future<void> copyText(String text) async {
    await Clipboard.setData(ClipboardData(text: text));
    toast = t('json.action.copied');
    notifyListeners();
  }

  void addFavorite(String toolId, String name, String value) {
    favorites.insert(
        0,
        FavoriteRecord(
            id: 'f-${DateTime.now().microsecondsSinceEpoch}',
            toolId: toolId,
            name: name,
            value: value));
    scheduleSave();
    notifyListeners();
  }

  void removeFavorite(String id) {
    favorites.removeWhere((item) => item.id == id);
    scheduleSave();
    notifyListeners();
  }

  void setJsonText(String value,
      {int? selectionStart, int? selectionEnd, bool recordUndo = true}) {
    if (detachedToolIds.contains('json')) return;
    json.document.apply(value,
        selectionStart: selectionStart ?? json.document.selectionStart,
        selectionEnd: selectionEnd ?? json.document.selectionEnd,
        recordUndo: recordUndo);
    json.notice = jsonEngine.validate(value).message;
    scheduleSave();
    notifyListeners();
  }

  void runJson(void Function() action) {
    if (detachedToolIds.contains('json')) return;
    try {
      action();
    } catch (error) {
      json.notice = error.toString();
    }
    scheduleSave();
    notifyListeners();
  }

  void formatJson({bool advanced = false}) => runJson(() {
        final source = json.document.text;
        final next = advanced
            ? jsonEngine.formatAdvanced(json.document.text, json.formatOptions)
            : jsonEngine.format(json.document.text,
                spaces: json.formatOptions.spaces);
        json.document.apply(next, selectionStart: 0, selectionEnd: 0);
        json.notice = jsonEngine.validate(next).message;
        _recordHistory('format', next, input: source);
      });

  void compressJson() => runJson(() {
        final source = json.document.text;
        final next = jsonEngine.compress(source);
        json.document.apply(next, selectionStart: 0, selectionEnd: 0);
        json.notice = jsonEngine.validate(next).message;
        _recordHistory('compress', next, input: source);
      });

  /// User-approved Field visual: transform into a local preview, preserving
  /// the input until an explicit apply. Source guards are never persisted.
  void previewJson({bool compact = false, bool advanced = false}) {
    try {
      final source = json.document.text;
      final next = compact
          ? jsonEngine.compress(source)
          : advanced
              ? jsonEngine.formatAdvanced(source, json.formatOptions)
              : jsonEngine.format(source, spaces: json.formatOptions.spaces);
      json.outputTitle =
          compact ? t('json.action.compress') : t('json.action.format');
      json.outputBody = next;
      json.previewSource = source;
      json.previewDocumentId = json.documentId;
      json.previewRevision = json.document.revision;
      json.notice = jsonEngine.validate(next).message;
    } catch (error) {
      json.notice = error.toString();
      // Preserve existing preview as read-only, but never let a previous
      // successful result silently overwrite invalid/new input.
      json.previewSource = null;
      json.previewRevision = null;
      json.previewDocumentId = null;
    }
    notifyListeners();
  }

  void previewJsonTransformation(
      String title, String Function(String) transform) {
    final source = json.document.text;
    json.previewSource = null;
    json.previewDocumentId = null;
    json.previewRevision = null;
    json.outputTitle = title;
    json.outputBody = '';
    try {
      json.outputBody = transform(source);
      json.previewSource = source;
      json.previewDocumentId = json.documentId;
      json.previewRevision = json.document.revision;
      json.notice = '';
    } catch (error) {
      json.notice = error.toString();
    }
    notifyListeners();
  }

  void updateJsonFormatOptions(JsonFormatOptions options) {
    json.formatOptions = options;
    json.previewSource = null;
    json.previewDocumentId = null;
    json.previewRevision = null;
    scheduleSave();
    notifyListeners();
  }

  bool get canApplyJsonPreview =>
      json.previewSource != null &&
      json.previewDocumentId == json.documentId &&
      json.previewRevision == json.document.revision &&
      json.previewSource == json.document.text;

  void applyJsonPreview() {
    if (detachedToolIds.contains('json') || !canApplyJsonPreview) return;
    final value = json.outputBody;
    final source = json.document.text;
    json.document.apply(value, selectionStart: 0, selectionEnd: 0);
    json.notice = jsonEngine.validate(value).message;
    _recordHistory('preview', value, input: source);
    json.previewSource = null;
    json.previewRevision = null;
    json.previewDocumentId = null;
    json.outputBody = '';
    scheduleSave();
    notifyListeners();
  }

  void clearJsonPreview() {
    json.previewSource = null;
    json.previewDocumentId = null;
    json.previewRevision = null;
    json.outputBody = '';
    notifyListeners();
  }

  void convertJson(String title, String Function(String input) convert,
          {String? source}) =>
      runJson(() {
        json.previewSource = null;
        json.previewDocumentId = null;
        json.previewRevision = null;
        json.outputTitle = title;
        json.outputBody = '';
        json.outputBody = convert(source ?? json.document.text);
      });

  void queryJsonPath() => convertJson(t('json.panel.jsonPath'),
      (input) => jsonPath.query(input, json.jsonPath));

  void applyJsonPath(String path) {
    json.jsonPath = path;
    json.pathPickerOpen = false;
    scheduleSave();
    notifyListeners();
  }

  void _recordHistory(String title, String output, {String? input}) {
    recordToolHistory(
        toolId: 'json',
        title: title,
        input: input ?? json.document.text,
        output: output);
  }

  void restoreHistory(HistoryRecord record) {
    if (record.toolId == 'json') {
      if (detachedToolIds.contains('json')) return;
      json.document.apply(record.input);
      json.previewSource = null;
      json.previewDocumentId = null;
      json.previewRevision = null;
      json.outputBody = record.output;
      json.historyOpen = false;
    } else {
      final session = localFor(record.toolId);
      session.left = record.input;
      session.right = record.output;
      session.historyOpen = false;
      activeToolId = record.toolId;
    }
    scheduleSave();
    notifyListeners();
  }

  Future<void> copyJson() async {
    await Clipboard.setData(ClipboardData(text: json.document.text));
    toast = t('json.action.copied');
    notifyListeners();
  }

  void clearJson() => runJson(() {
        json.document.apply('');
        json.notice = jsonEngine.validate('').message;
      });

  void _clearJsonResultForSwitch() {
    json.previewSource = null;
    json.previewDocumentId = null;
    json.previewRevision = null;
    json.outputTitle = '';
    json.outputBody = '';
    json.conversionInput = '';
    json.pathPickerOpen = false;
    json.historyOpen = false;
  }

  void _rememberJsonEditor(String id) {
    _jsonEditors.remove(id);
    _jsonEditors[id] = json.document;
    while (_jsonEditors.length > 8 ||
        _jsonEditors.values
                .fold<int>(0, (sum, editor) => sum + editor.retainedCodeUnits) >
            24 * 1024 * 1024) {
      if (_jsonEditors.length <= 1) break;
      _jsonEditors.remove(_jsonEditors.keys.first);
    }
  }

  void _saveJsonState(VaultDocument file, {bool markSaved = true}) {
    if (file.content != json.document.text || file.query != json.jsonPath)
      file.modified = DateTime.now();
    file.content = json.document.text;
    file.query = json.jsonPath;
    file.metadata['_editorView'] = {
      'selectionStart': json.document.selectionStart,
      'selectionEnd': json.document.selectionEnd,
      'scrollX': json.document.scrollX,
      'scrollY': json.document.scrollY,
      'formatOptions': json.formatOptions.toJson(),
      'wrap': json.wrap,
      'className': json.className,
      'findQuery': json.findQuery,
      'replaceText': json.replaceText,
      'findOptions': json.findOptions.toJson(),
    };
    if (markSaved) json.document.markSaved();
    _rememberJsonEditor(file.id);
  }

  void _preserveCurrentJson() {
    final current = _document(json.documentId);
    if (current != null && current.toolId == 'json') {
      _saveJsonState(current);
    } else if (json.documentId == null &&
        json.document.dirty &&
        json.document.text.isNotEmpty) {
      createJsonDocument(name: vault.uniqueName('untitled.json', 'json', null));
    }
  }

  String createJsonDocument({String name = 'untitled.json', String? parent}) {
    if (detachedToolIds.contains('json'))
      throw StateError('Editor is detached');
    final old = _document(json.documentId);
    if (old != null && old.toolId == 'json') _saveJsonState(old);
    final oldEditor = json.document;
    final id = vault.createDocument(
        toolId: 'json', name: name, content: oldEditor.text, parent: parent);
    json.document = EditorDocument(
        id: id,
        text: oldEditor.text,
        selectionStart: oldEditor.selectionStart,
        selectionEnd: oldEditor.selectionEnd)
      ..scrollX = oldEditor.scrollX
      ..scrollY = oldEditor.scrollY;
    // A Save of an unnamed draft carries its existing undo stack; a new copy
    // of a named document starts an independent history.
    if (old == null) {
      json.document = oldEditor;
    }
    json.documentId = id;
    jsonVaultPrefs.selectedEntryId = id;
    _clearJsonResultForSwitch();
    _saveJsonState(_document(id)!);
    scheduleSave();
    notifyListeners();
    return id;
  }

  String newBlankJson({String? parent}) {
    if (detachedToolIds.contains('json'))
      throw StateError('Editor is detached');
    _preserveCurrentJson();
    json.documentId = null;
    json.document = EditorDocument(text: '');
    json.jsonPath = r'$';
    json.className = 'Root';
    json.findQuery = '';
    json.replaceText = '';
    json.findOptions = const FindReplaceOptions();
    json.notice = '';
    final name = vault.uniqueName('untitled.json', 'json', parent);
    return createJsonDocument(name: name, parent: parent);
  }

  String createJsonFolder({String name = 'folder', String? parent}) {
    final id = vault.createFolder(toolId: 'json', name: name, parent: parent);
    jsonVaultPrefs.expanded.add(id);
    scheduleSave();
    notifyListeners();
    return id;
  }

  void openJsonDocument(String id) {
    if (detachedToolIds.contains('json')) return;
    final file = _document(id);
    if (file == null || file.toolId != 'json' || json.documentId == id) return;
    _preserveCurrentJson();
    final raw = file.metadata['_editorView'];
    final view =
        raw is Map ? Map<String, Object?>.from(raw) : <String, Object?>{};
    final cached = _jsonEditors.remove(id);
    if (cached != null && cached.text == file.content) {
      json.document = cached;
    } else {
      json.document = EditorDocument(id: id, text: file.content);
      json.document.restoreView(
          start:
              view['selectionStart'] is int ? view['selectionStart'] as int : 0,
          end: view['selectionEnd'] is int ? view['selectionEnd'] as int : 0,
          scrollX: (view['scrollX'] as num?)?.toDouble() ?? 0,
          scrollY: (view['scrollY'] as num?)?.toDouble() ?? 0);
    }
    json.document.markSaved();
    json.documentId = id;
    json.jsonPath = file.query.isEmpty ? r'$' : file.query;
    json.className = view['className'] as String? ?? 'Root';
    json.wrap = view['wrap'] as bool? ?? true;
    final format = view['formatOptions'];
    json.formatOptions = format is Map
        ? JsonFormatOptions.fromJson(Map<String, Object?>.from(format))
        : const JsonFormatOptions();
    json.findQuery = view['findQuery'] as String? ?? '';
    json.replaceText = view['replaceText'] as String? ?? '';
    final finds = view['findOptions'];
    json.findOptions = finds is Map
        ? FindReplaceOptions.fromJson(Map<String, Object?>.from(finds))
        : const FindReplaceOptions();
    json.notice = '';
    _clearJsonResultForSwitch();
    jsonVaultPrefs.selectedEntryId = id;
    jsonVaultPrefs.expanded.addAll(vault.ancestorsOf(id));
    _rememberJsonEditor(id);
    scheduleSave();
    notifyListeners();
  }

  void saveJsonDocument() {
    if (detachedToolIds.contains('json')) return;
    if (json.documentId == null) {
      createJsonDocument(name: vault.uniqueName('untitled.json', 'json', null));
      return;
    }
    final file = _document(json.documentId);
    if (file == null || file.toolId != 'json') return;
    _saveJsonState(file);
    scheduleSave();
    notifyListeners();
  }

  void deleteVaultEntry(String id) {
    if (detachedToolIds.isNotEmpty) return;
    final removed = vault.delete(id);
    _jsonEditors.removeWhere((key, _) => removed.contains(key));
    if (json.documentId != null && removed.contains(json.documentId)) {
      json.documentId = null;
      _clearJsonResultForSwitch();
    }
    if (note.documentId != null && removed.contains(note.documentId)) {
      note.documentId = null;
    }
    jsonVaultPrefs.expanded.removeAll(removed);
    noteVaultPrefs.expanded.removeAll(removed);
    for (final removedId in removed) {
      final dir = attachments.directoryFor(removedId);
      if (dir.existsSync()) {
        unawaited(dir.delete(recursive: true));
      }
    }
    scheduleSave();
    notifyListeners();
  }

  String createNoteDocument({String name = 'untitled.md', String? parent}) {
    if (detachedToolIds.contains('quickNote'))
      throw StateError('Editor is detached');
    if (note.documentId != null && note.document.dirty) {
      saveNoteDocument();
    }
    final id = vault.createDocument(
        toolId: 'quickNote',
        name: name,
        content: note.document.text,
        parent: parent);
    final file = _document(id);
    if (file == null) throw StateError('Failed to create note $id');
    file.metadata.addAll(note.metadata.toJson());
    note.metadata.title = name;
    file.metadata['title'] = name;
    note.documentId = id;
    noteVaultPrefs.selectedEntryId = id;
    note.document.markSaved();
    unawaited(_exportNoteFile(file));
    scheduleSave();
    notifyListeners();
    return id;
  }

  String createNoteFolder({String name = 'folder', String? parent}) {
    final id =
        vault.createFolder(toolId: 'quickNote', name: name, parent: parent);
    noteVaultPrefs.expanded.add(id);
    scheduleSave();
    notifyListeners();
    return id;
  }

  void openNoteDocument(String id) {
    if (detachedToolIds.contains('quickNote')) return;
    final file = _document(id);
    if (file == null || file.toolId != 'quickNote' || note.documentId == id)
      return;
    _preserveUntitledNote();
    if (note.documentId != id && note.documentId != null) {
      if (note.document.dirty) {
        final current = _document(note.documentId);
        if (current == null) {
          note.notice = '当前笔记保存失败，未切换。';
          notifyListeners();
          return;
        }
        saveNoteDocument();
      }
    }
    final switching = note.documentId != id;
    note.documentId = id;
    final parsed = parseNoteDocument(file.content);
    final packed = file.content.startsWith('---\n');
    final body = packed ? parsed.body : file.content;
    note.metadata = packed
        ? parsed.metadata
        : NoteMetadata.fromJson({
            ...file.metadata,
            'title': file.title,
          });
    note.wrap = note.metadata.lineWrap;
    note.document.apply(body, recordUndo: false);
    note.document.resetHistory();
    if (switching) {
      note.document.scrollX = 0;
      note.document.scrollY = 0;
    }
    note.document.markSaved();
    noteVaultPrefs.selectedEntryId = id;
    noteVaultPrefs.expanded.addAll(vault.ancestorsOf(id));
    scheduleSave();
    notifyListeners();
  }

  void saveNoteDocument() {
    if (detachedToolIds.contains('quickNote')) return;
    if (note.documentId == null) {
      createNoteDocument(
          name: vault.uniqueName('untitled.md', 'quickNote', null));
      return;
    }
    final file = _document(note.documentId);
    if (file == null) return;
    file.content = note.document.text;
    file.metadata
      ..clear()
      ..addAll(note.metadata.toJson());
    file.modified = DateTime.now();
    note.document.markSaved();
    unawaited(_exportNoteFile(file));
    // Attachments not referenced by the current text may still be needed by
    // undo, history, backups or an in-flight import. Never delete on save.
    scheduleSave();
    notifyListeners();
  }

  void setNoteText(String value,
      {int? selectionStart, int? selectionEnd, bool recordUndo = true}) {
    if (detachedToolIds.contains('quickNote')) return;
    note.document.apply(value,
        selectionStart: selectionStart ?? note.document.selectionStart,
        selectionEnd: selectionEnd ?? note.document.selectionEnd,
        recordUndo: recordUndo);
    scheduleSave();
    notifyListeners();
  }

  void applyQuickReplace(String action) {
    if (detachedToolIds.contains('quickNote')) return;
    try {
      note.document
          .transformSelectionOrAll((value) => runQuickReplace(value, action));
      note.notice = action;
    } catch (error) {
      note.notice = error.toString();
    }
    scheduleSave();
    notifyListeners();
  }

  bool _noteUnchanged(String? id, int revision) =>
      !detachedToolIds.contains('quickNote') &&
      note.documentId == id &&
      note.document.revision == revision;

  void _noteAttachmentChanged() {
    note.notice = t('note.attachmentChanged');
    notifyListeners();
  }

  Future<void> importNoteImage(File source) =>
      updateProtectedJob(() => _importNoteImage(source));
  Future<void> _importNoteImage(File source) async {
    if (detachedToolIds.contains('quickNote')) return;
    final id = note.documentId ?? createNoteDocument();
    final revision = note.document.revision;
    try {
      final relative = await attachments.importFile(id, source);
      if (!_noteUnchanged(id, revision)) {
        _noteAttachmentChanged();
        return;
      }
      await _insertNoteMarkdownImage(
          source.uri.pathSegments.isEmpty
              ? relative
              : source.uri.pathSegments.last,
          relative);
    } catch (error) {
      note.notice = error.toString();
      notifyListeners();
    }
  }

  Future<void> pasteNoteImageFromClipboard() =>
      updateProtectedJob(() => _pasteNoteImageFromClipboard());
  Future<void> _pasteNoteImageFromClipboard() async {
    if (detachedToolIds.contains('quickNote')) return;
    final originalId = note.documentId;
    final originalRevision = note.document.revision;
    try {
      final bytes = await desktopHost.readClipboardImage();
      if (!_noteUnchanged(originalId, originalRevision)) {
        _noteAttachmentChanged();
        return;
      }
      if (bytes == null || bytes.isEmpty) {
        note.notice = t('note.clipboardEmpty');
        notifyListeners();
        return;
      }
      final id = note.documentId ?? createNoteDocument();
      final revision = note.document.revision;
      final name = clipboardImageFileName(bytes);
      final relative =
          await attachments.importBytes(id, name: name, bytes: bytes);
      if (!_noteUnchanged(id, revision)) {
        _noteAttachmentChanged();
        return;
      }
      await _insertNoteMarkdownImage(name, relative);
    } catch (error) {
      note.notice = error.toString();
      notifyListeners();
    }
  }

  Future<void> _insertNoteMarkdownImage(String alt, String relative) async {
    alt = alt.replaceAll(RegExp(r'[\[\]\r\n]'), '_');
    final insertion = prepareMarkdownImageInsertion(
      note.document.text,
      TextSelectionRange(
          start: note.document.selectionStart, end: note.document.selectionEnd),
      '![$alt]($relative)',
    );
    note.document.apply(
      '${note.document.text.substring(0, insertion.start)}${insertion.text}${note.document.text.substring(insertion.end)}',
      selectionStart: insertion.caret,
      selectionEnd: insertion.caret,
    );
    saveNoteDocument();
    // Attachment success must include the durable document reference. Wait
    // for the queued mirror and workspace writes, not a later debounce.
    await persist();
  }

  void _preserveUntitledNote() {
    if (note.documentId == null &&
        note.document.text.isNotEmpty &&
        (note.document.dirty || note.document.text != noteSample)) {
      saveNoteDocument();
    }
  }

  /// New is distinct from Save/Save As. Preserve prior work before starting
  /// a blank note; never duplicate a previous note's attachment references.
  String newBlankNote() {
    if (detachedToolIds.contains('quickNote'))
      throw StateError('Editor is detached');
    _preserveUntitledNote();
    if (note.documentId != null && note.document.dirty) saveNoteDocument();
    note.documentId = null;
    note.metadata = NoteMetadata();
    note.wrap = true;
    note.document
        .apply('', selectionStart: 0, selectionEnd: 0, recordUndo: false);
    note.document.resetHistory();
    note.document.scrollX = 0;
    note.document.scrollY = 0;
    return createNoteDocument(
        name: vault.uniqueName('untitled.md', 'quickNote', null));
  }

  void importNoteMarkdown(String source, {String name = 'imported.md'}) {
    if (detachedToolIds.contains('quickNote')) return;
    _preserveUntitledNote();
    if (note.documentId != null && note.document.dirty) saveNoteDocument();
    // Validate the filename before replacing any active editor state.
    final unique =
        vault.uniqueName(DocumentVault.validName(name), 'quickNote', null);
    note.documentId = null;
    final parsed = parseNoteDocument(source);
    note.metadata = parsed.metadata;
    note.wrap = note.metadata.lineWrap;
    note.document.apply(parsed.body,
        selectionStart: 0, selectionEnd: 0, recordUndo: false);
    note.document.resetHistory();
    note.document.scrollX = 0;
    note.document.scrollY = 0;
    createNoteDocument(name: unique);
  }

  Future<void> copyNote() async {
    await Clipboard.setData(ClipboardData(text: note.document.text));
    toast = t('json.action.copied');
    notifyListeners();
  }

  void wrapNoteLines(String prefix) {
    if (detachedToolIds.contains('quickNote')) return;
    note.document.transformSelectionOrAll((value) => value
        .split('\n')
        .map((line) => line.trim().isEmpty ? line : '$prefix$line')
        .join('\n'));
    scheduleSave();
    notifyListeners();
  }

  void insertNoteColumn(String insertion) {
    if (detachedToolIds.contains('quickNote')) return;
    if (note.document.column == null) {
      note.document.setColumnFromSelection();
    }
    note.document.insertInColumn(insertion);
    scheduleSave();
    notifyListeners();
  }

  void deleteNoteColumn() {
    if (detachedToolIds.contains('quickNote')) return;
    if (note.document.column == null) {
      note.document.setColumnFromSelection();
    }
    note.document.deleteInColumn();
    scheduleSave();
    notifyListeners();
  }

  void markNoteColumn() {
    if (detachedToolIds.contains('quickNote')) return;
    note.document.setColumnFromSelection();
    notifyListeners();
  }

  void renameVaultEntry(String id, String name) {
    vault.rename(id, name);
    final file = _document(id);
    if (file?.toolId == 'quickNote' && note.documentId == id) {
      note.metadata.title = name;
    }
    scheduleSave();
    notifyListeners();
  }

  String duplicateVaultEntry(String id) {
    final copyId = vault.duplicate(id);
    scheduleSave();
    notifyListeners();
    return copyId;
  }

  Future<String?> duplicateNoteDocument(String id) async {
    final source = _document(id);
    if (source == null || source.toolId != 'quickNote') return null;
    if (note.documentId == id && note.document.dirty) saveNoteDocument();
    final content = source.content,
        parent = source.parentId,
        title = source.title;
    final metadata = Map<String, Object?>.from(source.metadata);
    final duplicateId = vault.allocateDocumentId();
    try {
      await attachments.copyForDuplicate(id, duplicateId);
      if (_document(id) != source ||
          source.content != content ||
          source.parentId != parent ||
          source.title != title)
        throw const FormatException('Original note changed before duplication');
      final name = vault.uniqueName(title, 'quickNote', parent);
      final prepared = VaultDocument(
          id: duplicateId,
          toolId: 'quickNote',
          title: name,
          content: content,
          parentId: parent,
          metadata: {...metadata, 'title': name});
      await _exportNoteFile(prepared);
      if (_document(id) != source ||
          source.content != content ||
          source.parentId != parent ||
          source.title != title ||
          vault.uniqueName(name, 'quickNote', parent) != name) {
        throw const FormatException(
            'Original note or destination changed before duplication');
      }
      vault.createDocument(
          id: duplicateId,
          toolId: 'quickNote',
          name: name,
          content: content,
          parent: parent);
      _document(duplicateId)!.metadata.addAll(prepared.metadata);
      scheduleSave();
      notifyListeners();
      return duplicateId;
    } catch (error) {
      note.notice = error.toString();
      notifyListeners();
      return null;
    }
  }

  String _notePacked(VaultDocument file) => serializeNoteDocument(NoteDocument(
      metadata: NoteMetadata.fromJson({...file.metadata, 'title': file.title}),
      body: file.content.startsWith('---\n')
          ? parseNoteDocument(file.content).body
          : file.content));
  Future<void> _writeNoteFile(VaultDocument file) =>
      mirror.write('vaults/quick-note/${file.id}.md', _notePacked(file));

  Future<void> _exportNoteFile(VaultDocument file) {
    final run =
        _writeQueue.catchError((_) {}).then((_) => _writeNoteFile(file));
    _writeQueue = run.catchError((_) {});
    return run;
  }

  void newHttpDraft() {
    if (http.sending) cancelHttp();
    clearHttpCredential();
    http.draft = HttpSession.emptyDraft();
    http.response = null;
    http.notice = '';
    notifyListeners();
  }

  void saveHttpDraft() {
    try {
      http.draft.id ??= 'http-${DateTime.now().microsecondsSinceEpoch}';
      final clean = HttpSession.safeTemplate(http.draft);
      final index =
          http.collection.indexWhere((item) => item.request.id == clean.id);
      final snapshot = SavedHttpRequest(request: clean);
      if (index >= 0) {
        http.collection[index] = SavedHttpRequest(
            request: clean, created: http.collection[index].created);
      } else {
        if (http.collection.length >= 200)
          throw const FormatException('Template limit reached');
        http.collection.add(snapshot);
      }
      http.notice = 'TEMPLATE_SAVED';
      scheduleSave();
    } catch (_) {
      http.notice = 'INVALID_TEMPLATE';
    }
    notifyListeners();
  }

  void importLegacyHttpTemplates() {
    final count = http.importLegacyTemplates();
    http.notice = 'LEGACY_TEMPLATES: $count';
    scheduleSave();
    notifyListeners();
  }

  void forgetLegacyHttp() {
    http.forgetLegacy();
    scheduleSave();
    notifyListeners();
  }

  void openHttpSaved(SavedHttpRequest item) {
    if (http.sending) cancelHttp();
    clearHttpCredential();
    http.draft = HttpSession.safeTemplate(item.request);
    http.response = null;
    http.notice = '';
    notifyListeners();
  }

  void deleteHttpSaved(String? id) {
    http.collection.removeWhere((item) => item.request.id == id);
    scheduleSave();
    notifyListeners();
  }

  String? get currentProxyAccount {
    try {
      return proxyCredentialAccount(
          settings.proxyHost, settings.proxyPort, settings.proxyUsername);
    } catch (_) {
      return null;
    }
  }

  String get currentProxyPassword => _proxyCredentialIdentity != null &&
          _proxyCredentialIdentity == currentProxyAccount
      ? settings.proxyPassword
      : '';
  void changeProxyIdentity(void Function() change) {
    final before = currentProxyAccount;
    change();
    if (before != currentProxyAccount) {
      _proxyCredentialIdentity = null;
      settings.proxyPassword = '';
    }
    scheduleSave();
    notifyListeners();
  }

  void setSessionProxyPassword(String password) {
    final account = currentProxyAccount;
    if (account == null) {
      credentialNotice = 'INVALID_PROXY_IDENTITY';
      return;
    }
    _proxyCredentialIdentity = account;
    settings.proxyPassword = password;
    credentialNotice = 'SESSION_ONLY';
    notifyListeners();
  }

  Future<void> saveProxyCredential() =>
      updateProtectedJob(() => _saveProxyCredential());
  Future<void> _saveProxyCredential() async {
    final account = currentProxyAccount, secret = currentProxyPassword;
    if (account == null || secret.isEmpty || !credentials.available) {
      credentialNotice = 'CREDENTIAL_UNAVAILABLE';
      notifyListeners();
      return;
    }
    try {
      await credentials.write(account, secret);
      credentialNotice = 'CREDENTIAL_SAVED';
    } catch (_) {
      credentialNotice = 'CREDENTIAL_FAILED';
    }
    notifyListeners();
  }

  Future<void> loadProxyCredential() =>
      updateProtectedJob(() => _loadProxyCredential());
  Future<void> _loadProxyCredential() async {
    final account = currentProxyAccount;
    if (account == null || !credentials.available) {
      credentialNotice = 'CREDENTIAL_UNAVAILABLE';
      notifyListeners();
      return;
    }
    try {
      final secret = await credentials.read(account);
      if (currentProxyAccount != account) {
        credentialNotice = 'IDENTITY_CHANGED';
      } else if (secret == null) {
        credentialNotice = 'CREDENTIAL_NOT_FOUND';
      } else {
        _proxyCredentialIdentity = account;
        settings.proxyPassword = secret;
        credentialNotice = 'CREDENTIAL_LOADED';
      }
    } catch (_) {
      credentialNotice = 'CREDENTIAL_FAILED';
    }
    notifyListeners();
  }

  Future<void> deleteProxyCredential() =>
      updateProtectedJob(() => _deleteProxyCredential());
  Future<void> _deleteProxyCredential() async {
    final account = currentProxyAccount;
    if (account == null || !credentials.available) {
      credentialNotice = 'CREDENTIAL_UNAVAILABLE';
      notifyListeners();
      return;
    }
    try {
      await credentials.delete(account);
      if (currentProxyAccount == account) {
        _proxyCredentialIdentity = null;
        settings.proxyPassword = '';
      }
      credentialNotice = 'CREDENTIAL_DELETED';
    } catch (_) {
      credentialNotice = 'CREDENTIAL_FAILED';
    }
    notifyListeners();
  }

  Uri _httpCredentialUri() {
    final uri = Uri.tryParse(http.draft.url.trim());
    if (uri == null ||
        uri.scheme != 'https' ||
        uri.host.isEmpty ||
        uri.authority.contains('@') ||
        uri.hasFragment) throw const FormatException('HTTPS_ORIGIN_REQUIRED');
    return uri;
  }

  void clearHttpCredential() {
    _httpCredentialOrigin = null;
    _httpCredentialAlias = null;
    _httpAuthorization = null;
    notifyListeners();
  }

  Future<void> setHttpAuthorization(String alias, String value,
          {bool save = false}) =>
      updateProtectedJob(() => _setHttpAuthorization(alias, value, save: save));
  Future<void> _setHttpAuthorization(String alias, String value,
      {bool save = false}) async {
    try {
      final uri = _httpCredentialUri(),
          account = originCredentialAccount(uri, alias);
      if (value.isEmpty ||
          value.length > 65536 ||
          value.codeUnits.any((c) => c < 32 || c == 127))
        throw const FormatException('INVALID_CREDENTIAL');
      if (save) {
        if (!credentials.available)
          throw const FormatException('CREDENTIAL_UNAVAILABLE');
        await credentials.write(account, value);
      }
      if (_httpCredentialUri().origin != uri.origin)
        throw const FormatException('IDENTITY_CHANGED');
      _httpCredentialOrigin = uri.origin;
      _httpCredentialAlias = alias;
      _httpAuthorization = value;
      http.notice = save ? 'CREDENTIAL_SAVED' : 'SESSION_ONLY';
    } catch (_) {
      http.notice = 'CREDENTIAL_FAILED';
    }
    notifyListeners();
  }

  Future<void> loadHttpAuthorization(String alias) =>
      updateProtectedJob(() => _loadHttpAuthorization(alias));
  Future<void> _loadHttpAuthorization(String alias) async {
    try {
      final uri = _httpCredentialUri(),
          account = originCredentialAccount(uri, alias);
      final secret = await credentials.read(account);
      if (secret == null) throw const FormatException('CREDENTIAL_NOT_FOUND');
      if (_httpCredentialUri().origin != uri.origin)
        throw const FormatException('IDENTITY_CHANGED');
      if (secret.isEmpty ||
          secret.length > 65536 ||
          secret.codeUnits.any((c) => c < 32 || c == 127))
        throw const FormatException('INVALID_CREDENTIAL');
      _httpCredentialOrigin = uri.origin;
      _httpCredentialAlias = alias;
      _httpAuthorization = secret;
      http.notice = 'CREDENTIAL_LOADED';
    } catch (_) {
      http.notice = 'CREDENTIAL_FAILED';
    }
    notifyListeners();
  }

  Future<void> deleteHttpAuthorization(String alias) =>
      updateProtectedJob(() => _deleteHttpAuthorization(alias));
  Future<void> _deleteHttpAuthorization(String alias) async {
    try {
      final uri = _httpCredentialUri(),
          account = originCredentialAccount(uri, alias);
      await credentials.delete(account);
      if (_httpCredentialOrigin == uri.origin &&
          _httpCredentialAlias == alias) {
        clearHttpCredential();
      }
      http.notice = 'CREDENTIAL_DELETED';
    } catch (_) {
      http.notice = 'CREDENTIAL_FAILED';
    }
    notifyListeners();
  }

  PreparedHttpRequest prepareCurrentHttp() {
    return prepareHttpRequest(http.draft,
        timeoutMs: http.timeoutMs > 0 ? http.timeoutMs : settings.httpTimeoutMs,
        followSameOrigin: http.followSameOrigin,
        allowRemoteCleartext: http.allowRemoteCleartext,
        boundAuthorization: _httpAuthorization,
        boundOrigin: _httpCredentialOrigin,
        proxy: HttpProxyConfig(
            enabled: settings.proxyEnabled,
            host: settings.proxyHost,
            port: settings.proxyPort,
            username: settings.proxyUsername,
            password: currentProxyPassword));
  }

  /// No implicit send from a mutable draft. UI must first prepare the snapshot
  /// and obtain a separate confirmation. The exact snapshot is passed here.
  Future<void> sendHttp({PreparedHttpRequest? confirmed}) =>
      updateProtectedJob(() => _sendHttp(confirmed: confirmed));
  Future<void> _sendHttp({PreparedHttpRequest? confirmed}) async {
    if (http.sending) return;
    var valid = false;
    if (confirmed != null) {
      try {
        valid = confirmed.matchesReview(prepareCurrentHttp());
      } catch (_) {}
    }
    if (confirmed == null || !valid) {
      http.notice = 'REVIEW_REQUIRED';
      notifyListeners();
      return;
    }
    http.activeRequestId = 'http-${DateTime.now().microsecondsSinceEpoch}';
    final requestId = http.activeRequestId;
    http.sending = true;
    http.notice = '';
    http.response = null;
    notifyListeners();
    final result = await httpSender.sendPrepared(
        requestId: requestId, prepared: confirmed);
    if (http.activeRequestId != requestId) return;
    http.response = result;
    http.sending = false;
    http.activeRequestId = '';
    if (!result.ok) http.notice = result.statusText;
    // HTTP content is always session-only. Never record request or response
    // in shared persistent tool history, even after a failed request.
    notifyListeners();
  }

  void cancelHttp() {
    if (http.activeRequestId.isNotEmpty)
      httpSender.cancel(http.activeRequestId);
    http.activeRequestId = '';
    http.sending = false;
    http.notice = 'ABORTED';
    notifyListeners();
  }

  void createHostProfile() {
    final profile = HostProfile(
        id: 'host-${DateTime.now().microsecondsSinceEpoch}',
        name: 'untitled',
        content: '127.0.0.1 localhost\n');
    host.profiles.add(profile);
    host.selectedId = profile.id;
    scheduleSave();
    notifyListeners();
  }

  void saveHostProfile() {
    host.selected?.modified = DateTime.now();
    scheduleSave();
    notifyListeners();
  }

  void deleteHostProfile() {
    host.profiles.removeWhere((item) => item.id == host.selectedId);
    host.selectedId = host.profiles.isEmpty ? null : host.profiles.first.id;
    scheduleSave();
    notifyListeners();
  }

  void applyHostToSystem() {
    host.notice = '系统 hosts 写入需要提权助手，本轮未实现。方案只保存在本产品数据目录，拒绝授权时不会标记为已应用到系统。';
    notifyListeners();
  }

  Future<void> refreshEnvironment() =>
      updateProtectedJob(() => _refreshEnvironment());
  Future<void> _refreshEnvironment() async {
    environmentProcess = await environmentStore.processEntries();
    environmentRuntime = environmentStore.runtimeEntries();
    final user = await environmentStore.readUser();
    environmentUser = [
      for (final entry in user.entries)
        EnvironmentEntry(key: entry.key, value: '[hidden]', scope: 'user')
    ]..sort((a, b) => a.key.compareTo(b.key));
    if (_closed) return;
    notifyListeners();
  }

  Future<String?> revealEnvironmentValue(String scope, String key) async {
    if (scope == 'process') return environmentStore.processValue(key);
    if (scope == 'runtime') return environmentStore.runtimeValue(key);
    if (scope == 'user') return (await environmentStore.readUser())[key];
    return null;
  }

  void editUserVariable(String key, String value) {
    final session = localFor('variables');
    session.options['userKey'] = key;
    session.options['userValue'] = value;
    notifyListeners();
  }

  Future<void> saveUserVariable() =>
      updateProtectedJob(() => _saveUserVariable());
  Future<void> _saveUserVariable() async {
    final session = localFor('variables');
    final key = (session.options['userKey'] ?? '').trim();
    if (!RegExp(r'^[A-Za-z_][A-Za-z0-9_]{0,127}$').hasMatch(key)) {
      session.notice = t('variables.invalidKey');
      notifyListeners();
      return;
    }
    final values = await environmentStore.readUser();
    values[key] = session.options['userValue'] ?? '';
    await environmentStore.writeUser(values);
    session.options['userValue'] = '';
    session.options['userKey'] = '';
    await refreshEnvironment();
    scheduleSave();
  }

  Future<void> deleteUserVariable(String key) =>
      updateProtectedJob(() => _deleteUserVariable(key));
  Future<void> _deleteUserVariable(String key) async {
    final values = await environmentStore.readUser();
    values.remove(key);
    await environmentStore.writeUser(values);
    await refreshEnvironment();
    scheduleSave();
  }

  Future<void> detectRuntimes() => updateProtectedJob(() => _detectRuntimes());
  Future<void> _detectRuntimes() async {
    runtime.statuses = await runtimeService.detect(
      javaPath: settings.javaPath,
      groovyPath: settings.groovyPath,
      pythonPath: settings.pythonPath,
      nodePath: settings.nodePath,
    );
    if (_closed) return;
    notifyListeners();
  }

  PreparedRuntime prepareRuntime() => PreparedRuntime(
      runtime: runtime.runtime,
      code: runtime.code,
      rawArguments: runtime.arguments[runtime.runtime] ?? '',
      cwd: runtime.workingDirectories[runtime.runtime] ?? '',
      javaPath: settings.javaPath,
      groovyPath: settings.groovyPath,
      pythonPath: settings.pythonPath,
      nodePath: settings.nodePath);
  Future<void> runRuntime({PreparedRuntime? confirmed}) =>
      updateProtectedJob(() => _runRuntime(confirmed: confirmed));
  Future<void> _runRuntime({PreparedRuntime? confirmed}) async {
    final session = runtime;
    if (session.running) return;
    if (confirmed == null || !confirmed.matches(prepareRuntime())) {
      session.notice = 'REVIEW_REQUIRED';
      notifyListeners();
      return;
    }
    final id =
        'run-${DateTime.now().microsecondsSinceEpoch}-${confirmed.runtime}';
    session.requestId = id;
    session.running = true;
    session.notice = '';
    session.stdout = '';
    session.stderr = '';
    session.result = null;
    notifyListeners();
    try {
      final result = await runtimeService.run(
          requestId: id,
          runtime: confirmed.runtime,
          code: confirmed.code,
          arguments: parseRuntimeArguments(confirmed.rawArguments),
          workingDirectory: confirmed.cwd,
          javaPath: confirmed.javaPath,
          groovyPath: confirmed.groovyPath,
          pythonPath: confirmed.pythonPath,
          nodePath: confirmed.nodePath);
      if (session.requestId != id || _closed) return;
      session.result = result;
      session.stdout = result.stdout;
      session.stderr = result.stderr;
      session.notice = [
        if (result.timedOut) 'TIMEOUT',
        if (result.cancelled) 'CANCELLED',
        if (result.truncated) 'TRUNCATED',
        if (result.exitCode != 0) 'exit ${result.exitCode}'
      ].join(' ');
    } catch (_) {
      if (session.requestId == id && !_closed)
        session.notice = 'RUNTIME_FAILED';
    } finally {
      if (session.requestId == id) session.running = false;
      if (!_closed) notifyListeners();
    }
  }

  Future<void> stopRuntime() => updateProtectedJob(() => _stopRuntime());
  Future<void> _stopRuntime() async {
    final id = runtime.requestId;
    runtime.requestId = '';
    runtime.running = false;
    await runtimeService.cancel(id);
    if (runtime.requestId.isEmpty && !_closed) {
      runtime.notice = 'CANCELLED';
      notifyListeners();
    }
  }

  PreparedTranslation prepareTranslation() => PreparedTranslation(
      text: translation.source,
      sourceLang: translation.sourceLang,
      targetLang: translation.targetLang,
      timeoutMs: settings.translationTimeoutMs,
      proxy: HttpProxyConfig(
          enabled: settings.proxyEnabled,
          host: settings.proxyHost,
          port: settings.proxyPort,
          username: settings.proxyUsername,
          password: currentProxyPassword));
  Future<void> translateText({PreparedTranslation? confirmed}) =>
      updateProtectedJob(() => _translateText(confirmed: confirmed));
  Future<void> _translateText({PreparedTranslation? confirmed}) async {
    final session = translation;
    if (session.translating) return;
    var valid = false;
    if (confirmed != null) {
      try {
        valid = confirmed.matches(prepareTranslation());
      } catch (_) {}
    }
    if (!valid || confirmed == null) {
      session.notice = 'REVIEW_REQUIRED';
      notifyListeners();
      return;
    }
    final id = 'tr-${DateTime.now().microsecondsSinceEpoch}';
    session.requestId = id;
    session.translating = true;
    session.notice = '';
    session.target = '';
    notifyListeners();
    try {
      final result = await translationClient.translate(
          requestId: id,
          text: confirmed.text,
          sourceLang: confirmed.sourceLang,
          targetLang: confirmed.targetLang,
          timeoutMs: confirmed.timeoutMs,
          proxy: confirmed.proxy);
      if (session.requestId != id || _closed) return;
      if (session.source != confirmed.text ||
          session.sourceLang != confirmed.sourceLang ||
          session.targetLang != confirmed.targetLang) {
        session.notice = 'STALE_RESULT';
        return;
      }
      session.target = result.text;
      session.provider = result.provider;
    } catch (e) {
      if (session.requestId == id && !_closed)
        session.notice =
            e is FormatException ? e.message.toString() : 'TRANSLATION_FAILED';
    } finally {
      if (session.requestId == id) session.translating = false;
      if (!_closed) notifyListeners();
    }
  }

  void cancelTranslation() {
    translationClient.cancel(translation.requestId);
    translation.requestId = '';
    translation.translating = false;
    translation.notice = 'ABORTED';
    notifyListeners();
  }

  Future<void> refreshHardware({bool includeIdentities = false}) async {
    final token = ++_hardwareGeneration;
    hardwareBusy = true;
    hardwareSnapshot = null;
    notifyListeners();
    try {
      final result =
          await collectSystemInfo(includeIdentities: includeIdentities)
              .timeout(const Duration(seconds: 8));
      if (!_closed && token == _hardwareGeneration) hardwareSnapshot = result;
    } catch (_) {
    } finally {
      if (!_closed && token == _hardwareGeneration) {
        hardwareBusy = false;
        notifyListeners();
      }
    }
  }

  void clearHardware() {
    _hardwareGeneration++;
    hardwareSnapshot = null;
    hardwareBusy = false;
    notifyListeners();
  }

  List<String> get imageTargets => imageSelected.isNotEmpty
      ? imageSelected.toList()
      : [if (imageCurrentName != null) imageCurrentName!];

  Future<void> refreshImages({String? preferred}) async {
    if (_imageRefreshing) return;
    _imageRefreshing = true;
    try {
      imageAssets = await imageLibrary.list();
      if (_closed) return;
      final existing = imageAssets.map((v) => v.name).toSet();
      final candidate = preferred ?? imageCurrentName;
      final name = candidate != null && existing.contains(candidate)
          ? candidate
          : (imageAssets.isEmpty ? null : imageAssets.first.name);
      imageSelected.removeWhere((item) => !existing.contains(item));
      if (name == null) {
        imageCurrent = null;
        imageCurrentName = null;
        imageSelected.clear();
      } else {
        await selectImage(name);
      }
      if (!_closed) notifyListeners();
    } catch (error) {
      if (!_closed) {
        imageNotice = error.toString();
        notifyListeners();
      }
    } finally {
      _imageRefreshing = false;
    }
  }

  Future<void> selectImage(String name) async {
    final token = ++_imageSelectionGeneration;
    try {
      final loaded = await imageLibrary.read(name);
      if (_closed || token != _imageSelectionGeneration) return;
      imageCurrent = loaded;
      imageCurrentName = name;
      imageFit = true;
      if (imageSelected.isEmpty) imageSelected.add(name);
    } catch (error) {
      if (_closed || token != _imageSelectionGeneration) return;
      imageCurrent = null;
      imageCurrentName = null;
      imageNotice = error.toString();
    }
    if (!_closed) notifyListeners();
  }

  void toggleImageSelection(String name, bool selected) {
    if (selected) {
      imageSelected.add(name);
    } else {
      imageSelected.remove(name);
    }
    notifyListeners();
  }

  Future<void> importImageFiles(List<File> files) =>
      updateProtectedJob(() => _importImageFiles(files));
  Future<void> _importImageFiles(List<File> files) async {
    if (imageBusy) return;
    if (files.length > 20) {
      imageNotice = 'Choose at most 20 images at once.';
      notifyListeners();
      return;
    }
    String? last;
    final messages = <String>[];
    for (final file in files) {
      if (_closed) break;
      try {
        final asset = await imageLibrary.saveUnique(
            name: file.uri.pathSegments.last,
            bytes: await imageLibrary.readSelected(file));
        last = asset.name;
        messages.add('✓ ${asset.name}');
      } catch (e) {
        messages.add('✕ ${file.uri.pathSegments.last}: $e');
      }
    }
    if (!_closed) {
      imageNotice = messages.join('\n');
      await refreshImages(preferred: last);
    }
  }

  Future<void> importImageBase64(String value) =>
      updateProtectedJob(() => _importImageBase64(value));
  Future<void> _importImageBase64(String value) async {
    try {
      if (value.length > ImageLibrary.maxBytes * 2)
        throw const FormatException('Base64 exceeds size limit');
      final dataUrl = ensureImageDataUrl(value);
      final saved = await imageLibrary.saveDataUrl(
          name: 'Base64-${DateTime.now().millisecondsSinceEpoch}.png',
          dataUrl: dataUrl);
      imagePanel = '';
      imageNotice = '';
      await refreshImages(preferred: saved.name);
    } catch (error) {
      imageNotice = error.toString();
      notifyListeners();
    }
  }

  Future<void> exportCurrentImageBase64() async {
    final current = imageCurrent;
    if (current == null) return;
    imageBase64Result = imageToDataUrl(current.bytes,
        mime: current.name.toLowerCase().endsWith('.svg')
            ? 'image/svg+xml'
            : current.name.toLowerCase().endsWith('.jpg') ||
                    current.name.toLowerCase().endsWith('.jpeg')
                ? 'image/jpeg'
                : current.name.toLowerCase().endsWith('.webp')
                    ? 'image/webp'
                    : current.name.toLowerCase().endsWith('.gif')
                        ? 'image/gif'
                        : current.name.toLowerCase().endsWith('.bmp')
                            ? 'image/bmp'
                            : 'image/png');
    imageNotice = '${current.size} B · Base64 ready';
    imagePanel = 'base64';
    notifyListeners();
  }

  Future<void> renameCurrentImage() =>
      updateProtectedJob(() => _renameCurrentImage());
  Future<void> _renameCurrentImage() async {
    final current = imageCurrentName,
        next = (localFor('image').options['rename'] ?? '').trim();
    if (current == null || next.isEmpty || imageBusy) return;
    try {
      final renamed = await imageLibrary.rename(current, next);
      await refreshImages(preferred: renamed.name);
    } catch (e) {
      imageNotice = e.toString();
      if (!_closed) notifyListeners();
    }
  }

  Future<void> deleteSelectedImages({List<String>? confirmedNames}) =>
      updateProtectedJob(
          () => _deleteSelectedImages(confirmedNames: confirmedNames));
  Future<void> _deleteSelectedImages({List<String>? confirmedNames}) async {
    // UI supplies the exact frozen selection after explicit confirmation.
    if (confirmedNames == null || confirmedNames.isEmpty || imageBusy) return;
    try {
      await imageLibrary.delete(List<String>.of(confirmedNames));
      imageCurrent = null;
      imageCurrentName = null;
      imageSelected.clear();
      await refreshImages();
    } catch (e) {
      imageNotice = e.toString();
      if (!_closed) notifyListeners();
    }
  }

  Future<void> exportImages(Directory directory) =>
      updateProtectedJob(() => _exportImages(directory));
  Future<void> _exportImages(Directory directory) async {
    final frozen = List<String>.of(imageTargets);
    try {
      imageNotice = await imageLibrary.exportTo(frozen, directory);
    } catch (e) {
      imageNotice = e.toString();
    }
    if (!_closed) notifyListeners();
  }

  Future<void> setMessageBoardPresenting(bool value) async {
    messageBoard.presenting = value;
    final awake = await desktopHost.setPreventDisplaySleep(value);
    messageBoard.displayAwake = awake;
    if (value && !awake) {
      toast = t('messageBoard.sleepHint');
    }
    notifyListeners();
  }

  bool dataOperationBusy = false;
  String? lastRecoveryPath;
  Future<void> createBackup() async {
    if (dataOperationBusy) return;
    dataOperationBusy = true;
    dataNotice = '';
    notifyListeners();
    try {
      await persist();
      final dest = await SnapshotBackup.create(paths);
      lastBackupPath = dest.path;
      dataNotice = t('settings.backupDone');
    } catch (error) {
      dataNotice = error.toString();
    } finally {
      dataOperationBusy = false;
      notifyListeners();
    }
  }

  Future<void> restoreBackup(Directory snapshot) async {
    if (detachedToolIds.isNotEmpty) {
      dataNotice = _windowText(
          '请先合并独立编辑窗口。',
          'Dock detached editors before restoring a backup.',
          'バックアップ復元前に編集ウィンドウを戻してください。');
      notifyListeners();
      return;
    }
    if (dataOperationBusy) return;
    dataOperationBusy = true;
    lastRecoveryPath = null;
    dataNotice = '';
    notifyListeners();
    try {
      await persist();
      _pauseAutosave = true;
      await _writeQueue.catchError((_) {});
      final before = jsonEncode(_workspaceJson());
      final settingsBefore = jsonEncode(settings.toJson());
      final recovery = await SnapshotBackup.restore(snapshot, paths,
          allowPublish: () =>
              jsonEncode(_workspaceJson()) == before &&
              jsonEncode(settings.toJson()) == settingsBefore);
      lastRecoveryPath = recovery.path;
      await _hydrateFromDisk();
      dataNotice = t('settings.restoreDone');
      _pauseAutosave = storeError != null;
    } catch (error) {
      dataNotice = error.toString();
      _pauseAutosave = storeError != null;
      if (!_pauseAutosave) scheduleSave();
    } finally {
      dataOperationBusy = false;
      notifyListeners();
    }
  }

  Future<void> captureScreenshotToLibrary() =>
      updateProtectedJob(() => _captureScreenshotToLibrary());
  Future<void> _captureScreenshotToLibrary() async {
    final bytes = await desktopHost.captureScreenRegion();
    if (bytes == null) {
      noteImageDesktopGap(desktopCaps.screenshot
          ? t('image.screenshotDenied')
          : t('image.screenshotPending'));
      return;
    }
    try {
      final size = await ImageJob()
          .run<Map<String, Object?>>({'op': 'inspect', 'bytes': bytes});
      screenshotDraft = bytes;
      screenshotCropLeft = 0;
      screenshotCropTop = 0;
      screenshotCropWidth = size['width'] as int;
      screenshotCropHeight = size['height'] as int;
      imagePanel = 'screenshot';
      imageNotice = t('image.screenshotCropHint', {
        'width': '$screenshotCropWidth',
        'height': '$screenshotCropHeight',
      });
      notifyListeners();
    } catch (error) {
      noteImageDesktopGap(error.toString());
    }
  }

  Future<void> confirmScreenshotDraft({required bool crop}) =>
      updateProtectedJob(() => _confirmScreenshotDraft(crop: crop));
  Future<void> _confirmScreenshotDraft({required bool crop}) async {
    final draft = screenshotDraft;
    if (draft == null) return;
    try {
      final bytes = crop
          ? await ImageJob().run<Uint8List>({
              'op': 'crop',
              'bytes': draft,
              'left': screenshotCropLeft,
              'top': screenshotCropTop,
              'width': screenshotCropWidth,
              'height': screenshotCropHeight
            })
          : draft;
      final saved = await imageLibrary.saveUnique(
          name: 'Screenshot-${DateTime.now().millisecondsSinceEpoch}.png',
          bytes: bytes);
      cancelScreenshotDraft();
      await refreshImages(preferred: saved.name);
    } catch (error) {
      noteImageDesktopGap(error.toString());
    }
  }

  void cancelScreenshotDraft() {
    screenshotDraft = null;
    if (imagePanel == 'screenshot') imagePanel = '';
    notifyListeners();
  }

  Future<void> pickScreenColorInto(String toolId) =>
      updateProtectedJob(() => _pickScreenColorInto(toolId));
  Future<void> _pickScreenColorInto(String toolId) async {
    final color = await desktopHost.pickScreenColor();
    if (color == null) {
      toast = desktopCaps.screenColor
          ? t('color.pickDenied')
          : t('color.pickPending');
      notifyListeners();
      return;
    }
    runLocal(toolId, (session) {
      session.left = color;
    });
  }

  Future<void> importClipboardImageToLibrary() =>
      updateProtectedJob(() => _importClipboardImageToLibrary());
  Future<void> _importClipboardImageToLibrary() async {
    final bytes = await desktopHost.readClipboardImage();
    if (bytes == null || bytes.isEmpty) {
      noteImageDesktopGap(t('image.clipboardEmpty'));
      return;
    }
    try {
      final saved = await imageLibrary.saveUnique(
          name: clipboardImageFileName(bytes), bytes: bytes);
      await refreshImages(preferred: saved.name);
    } catch (error) {
      noteImageDesktopGap(error.toString());
    }
  }

  void noteImageDesktopGap(String message) {
    imageNotice = message;
    notifyListeners();
  }

  Future<void> applyDesktopPolicy({bool launch = false}) async {
    await desktopHost.applyWindowPolicy(
      closeBehavior: settings.closeBehavior.name,
      trayEnabled: settings.trayEnabled,
      startMaximized: launch && settings.startMaximized,
    );
    desktopCaps = await desktopHost.capabilities();
    notifyListeners();
  }

  CloseBehavior get effectiveCloseBehavior => WindowPolicy.effectiveClose(
        requested: settings.closeBehavior,
        trayEnabled: settings.trayEnabled,
        trayAvailable: desktopCaps.tray,
      );

  Future<void> handleNativeCloseRequested() async {
    if (updateRestartBusy) {
      cancelUpdateRestart();
      return;
    }
    switch (effectiveCloseBehavior) {
      case CloseBehavior.ask:
        closePrompt = true;
        notifyListeners();
      case CloseBehavior.hide:
        await confirmClose(CloseDecision.hide);
      case CloseBehavior.quit:
        await confirmClose(CloseDecision.quit);
    }
  }

  Future<void> confirmClose(CloseDecision decision) async {
    if (updateRestartBusy) {
      cancelUpdateRestart();
      return;
    }
    closePrompt = false;
    if (decision == CloseDecision.cancel) {
      await desktopHost.performCloseAction('cancel');
      notifyListeners();
      return;
    }
    if (decision == CloseDecision.hide &&
        WindowPolicy.effectiveClose(
              requested: CloseBehavior.hide,
              trayEnabled: settings.trayEnabled,
              trayAvailable: desktopCaps.tray,
            ) !=
            CloseBehavior.hide) {
      toast = t('settings.hideNeedsTray');
      closePrompt = true;
      notifyListeners();
      return;
    }
    if (decision == CloseDecision.quit && _composingEditors.isNotEmpty) {
      toast = _windowText(
          '请先完成输入法候选文字。',
          'Finish the marked IME text before quitting.',
          '入力中の文字を確定してから終了してください。');
      notifyListeners();
      return;
    }
    if (decision == CloseDecision.quit && detachedToolIds.isNotEmpty) {
      for (final id in detachedToolIds.toList()) {
        unawaited(dockTool(id));
      }
      toast = _windowText(
          '请先完成独立窗口保存，再退出应用。',
          'Return detached editors before quitting.',
          '別の編集ウィンドウを戻してから終了してください。');
      notifyListeners();
      return;
    }
    try {
      await persist();
      if (storeError != null || _pauseAutosave)
        throw StateError('Workspace not saved');
    } catch (_) {
      toast = _windowText('保存失败，应用保持打开。', 'Save failed; app remains open.',
          '保存失敗。アプリは開いたままです。');
      notifyListeners();
      return;
    }
    await desktopHost.performCloseAction(decision.name);
    notifyListeners();
  }

  void cancelClosePrompt() {
    closePrompt = false;
    unawaited(desktopHost.performCloseAction('cancel'));
    notifyListeners();
  }

  Future<void> compressSelectedImages(
          CompressImageOptions options, String mode) =>
      _prepareImages('compress', options, 'compressed', options.format);
  Future<void> watermarkSelectedImages(WatermarkImageOptions options) =>
      _prepareImages('watermark', options, 'watermarked', 'auto');
  Future<void> vectorizeSelectedImages(VectorizeOptions options) =>
      _prepareImages('svg', options, 'vector', 'svg');

  void cancelImageTask() {
    _imageCancelled = true;
    _imageWorker?.cancel();
  }

  void clearPreparedImages() {
    if (imageBusy) return;
    imagePrepared.clear();
    imageNotice = '';
    if (!_closed) notifyListeners();
  }

  Future<void> _prepareImages(
      String operation, Object options, String suffix, String format) async {
    if (imageBusy) return;
    final names = List<String>.of(imageTargets);
    if (names.isEmpty || names.length > 20) {
      imageNotice = 'Choose 1–20 library images.';
      notifyListeners();
      return;
    }
    imageBusy = true;
    _imageCancelled = false;
    imageDone = 0;
    imageTotal = names.length;
    imagePrepared.clear();
    imageNotice = '';
    notifyListeners();
    final errors = <String>[];
    var total = 0;
    try {
      for (final name in names) {
        if (_closed || _imageCancelled) break;
        try {
          final source = await imageLibrary.read(name);
          if (_closed || _imageCancelled) break;
          if (name.toLowerCase().endsWith('.svg'))
            throw const FormatException(
                'Choose a raster image for this operation');
          final job = ImageJob();
          _imageWorker = job;
          final bytes = await job.run<Uint8List>(
              {'op': operation, 'options': options, 'bytes': source.bytes});
          if (_closed || _imageCancelled) break;
          if (bytes.length > 64 * 1024 * 1024 - total)
            throw const FormatException(
                'Prepared batch exceeds 64 MiB; use smaller batches');
          final outputName = operation == 'svg'
              ? processedImageName(name, suffix, 'png')
                  .replaceFirst(RegExp(r'\.png$'), '.svg')
              : processedImageName(name, suffix, format);
          imagePrepared.add(PreparedImageVariant(
              sourceName: name,
              outputName: outputName,
              before: source.size,
              bytes: bytes));
          total += bytes.length;
        } catch (e) {
          if (!_imageCancelled) errors.add('$name: $e');
        }
        imageDone++;
        if (!_closed) notifyListeners();
      }
      if (!_closed)
        imageNotice = [
          if (_imageCancelled) 'Cancelled — completed previews retained.',
          ...errors
        ].join('\n');
    } finally {
      _imageWorker = null;
      imageBusy = false;
      if (!_closed) notifyListeners();
    }
  }

  Future<void> savePreparedImages() =>
      updateProtectedJob(() => _savePreparedImages());
  Future<void> _savePreparedImages() async {
    if (imageBusy || imagePrepared.isEmpty) return;
    final frozen = List<PreparedImageVariant>.of(imagePrepared);
    imageBusy = true;
    _imageCancelled = false;
    imageDone = 0;
    imageTotal = frozen.length;
    imageNotice = '';
    notifyListeners();
    String? preferred;
    final saved = <PreparedImageVariant>[];
    final notices = <String>[];
    try {
      for (final item in frozen) {
        if (_closed || _imageCancelled) break;
        try {
          final asset = await imageLibrary.saveUnique(
              name: item.outputName, bytes: item.bytes);
          preferred ??= asset.name;
          saved.add(item);
          notices.add('✓ ${asset.name}');
        } catch (e) {
          notices.add('✕ ${item.outputName}: $e');
        }
        imageDone++;
        if (!_closed) notifyListeners();
      }
      if (!_closed) {
        imagePrepared.removeWhere(saved.contains);
        imageNotice = notices.join('\n');
        await refreshImages(preferred: preferred);
      }
    } finally {
      imageBusy = false;
      if (!_closed) notifyListeners();
    }
  }

  EditorDocument _editorFor(String id) =>
      id == 'json' ? json.document : note.document;
  String? _activeDocumentFor(String id) =>
      id == 'json' ? json.documentId : note.documentId;
  String _windowText(String zh, String en, String ja) =>
      switch (settings.language) {
        AppLanguage.zhCN => zh,
        AppLanguage.jaJP => ja,
        _ => en
      };
  String _leaseToken() {
    final random = Random.secure();
    return List.generate(
            24, (_) => random.nextInt(256).toRadixString(16).padLeft(2, '0'))
        .join();
  }

  Future<void> detachTool(String id) async {
    if (id == 'mootool') return;
    if (_composingEditors.contains(id)) {
      toast = _windowText(
          '请先确认输入法候选文字。',
          'Finish the marked IME text before detaching.',
          '入力中の文字を確定してから分離してください。');
      notifyListeners();
      return;
    }
    if (!canDetach(id) || dataOperationBusy || storeError != null) {
      toast = t('window.detachUnavailable');
      notifyListeners();
      return;
    }
    if (_detachedLeases.containsKey(id)) {
      final lease = _detachedLeases[id]!;
      if (lease.ready) await desktopHost.focusDetached(id, lease.token);
      return;
    }
    final document = _editorFor(id);
    if (utf8.encode(document.text).length > _detachedLimit) {
      toast = _windowText(
          '文档过大，保持在主窗口编辑。',
          'Document exceeds detached editor limit; keep it in the main window.',
          '文書が大きすぎるためメインで編集してください。');
      notifyListeners();
      return;
    }
    final lease =
        _DetachedLease(id, _leaseToken(), document, _activeDocumentFor(id));
    final begin = coordinator.beginTransfer(TransferRequest(
        sessionId: id,
        sourceWindowId: 'main',
        targetWindowId: 'detached-$id',
        revision: document.revision,
        text: document.text,
        selectionStart: document.selectionStart,
        selectionEnd: document.selectionEnd,
        undoDepth: 0));
    if (!begin.ok) return;
    _detachedLeases[id] = lease;
    detachedToolIds.add(id);
    notifyListeners();
    lease.startupTimer = Timer(const Duration(seconds: 15), () {
      if (identical(_detachedLeases[id], lease) && !lease.ready)
        unawaited(_abortDetached(lease));
    });
    try {
      final payload = <String, Object?>{
        'id': id,
        'token': lease.token,
        'revision': lease.initialRevision,
        'text': document.text,
        'selectionStart': document.selectionStart,
        'selectionEnd': document.selectionEnd,
        'scrollX': document.scrollX,
        'scrollY': document.scrollY,
        'language': settings.language.name,
        'theme': settings.theme.name,
        'fontSize':
            id == 'quickNote' ? settings.noteFontSize : settings.editorFontSize,
        'style': settings.interfaceStyle.name,
        'accent': settings.accentColor,
        'quietTextures': settings.quietTextures,
        'frostedSurfaces': settings.frostedSurfaces,
        'wrap': settings.softWrap
      };
      if (!await desktopHost.openDetached(payload) &&
          identical(_detachedLeases[id], lease)) await _abortDetached(lease);
    } catch (_) {
      if (identical(_detachedLeases[id], lease)) await _abortDetached(lease);
    }
  }

  Future<void> _abortDetached(_DetachedLease lease) async {
    lease.startupTimer?.cancel();
    if (!identical(_detachedLeases[lease.id], lease) ||
        lease.ready ||
        lease.ending) return;
    lease.ending = true; // reject readiness while native startup is revoked
    await desktopHost.abortDetached(lease.id, lease.token);
    coordinator.abort(lease.id);
    _detachedLeases.remove(lease.id);
    detachedToolIds.remove(lease.id);
    toast = _windowText(
        '独立窗口未能启动，原会话已保留。',
        'Detached window did not start; original session retained.',
        '別ウィンドウ起動失敗。元のセッションは保持。');
    if (!_closed) notifyListeners();
  }

  Future<bool> _receiveDetached(Map<String, Object?> event) async {
    if (_closed || event['id'] is! String || event['token'] is! String)
      return false;
    final id = event['id'] as String, lease = _detachedLeases[id];
    if (lease == null ||
        lease.token != event['token'] ||
        !identical(lease.document, _editorFor(id)) ||
        lease.documentId != _activeDocumentFor(id) ||
        lease.document.revision != lease.expectedRevision ||
        dataOperationBusy) return false;
    final type = event['type'];
    if (type == 'ready') {
      if (lease.ready ||
          lease.ending ||
          event['revision'] != lease.initialRevision) return false;
      final ack = coordinator.ack(id, 'detached-$id', lease.initialRevision);
      if (!ack.ok) return false;
      lease.ready = true;
      lease.startupTimer?.cancel();
      notifyListeners();
      return true;
    }
    if (!lease.ready ||
        lease.ending ||
        coordinator.ownerOf(id) != 'detached-$id') return false;
    if (type == 'edit') {
      final text = event['text'],
          start = event['selectionStart'],
          end = event['selectionEnd'],
          seq = event['sequence'];
      if (text is! String ||
          start is! int ||
          end is! int ||
          seq != lease.sequence + 1 ||
          start < 0 ||
          end < 0 ||
          start > text.length ||
          end > text.length ||
          utf8.encode(text).length > _detachedLimit) return false;
      if (text != lease.document.text) {
        lease.document.apply(text, selectionStart: start, selectionEnd: end);
      } else {
        lease.document.restoreView(start: start, end: end);
      }
      final sx = event['scrollX'], sy = event['scrollY'];
      if (sx is num &&
          sy is num &&
          sx.isFinite &&
          sy.isFinite &&
          sx >= 0 &&
          sy >= 0) {
        lease.document.scrollX = sx.toDouble();
        lease.document.scrollY = sy.toDouble();
      }
      lease.expectedRevision = lease.document.revision;
      lease.sequence++;
      scheduleSave();
      notifyListeners();
      return true;
    }
    if (type == 'save' || type == 'close') {
      if (event['sequence'] != lease.sequence || _pauseAutosave) return false;
      lease.ending = true;
      try {
        await persist();
        if (storeError != null ||
            lease.document.revision != lease.expectedRevision) return false;
        if (type == 'close') {
          coordinator.forceOwner(id, 'main');
          _detachedLeases.remove(id);
          detachedToolIds.remove(id);
          scheduleSave();
        }
        if (!_closed) notifyListeners();
        return true;
      } catch (_) {
        return false;
      } finally {
        lease.ending = false;
      }
    }
    return false;
  }

  Future<void> focusDetachedTool(String id) async {
    final lease = _detachedLeases[id];
    if (lease?.ready == true) await desktopHost.focusDetached(id, lease!.token);
  }

  Future<void> dockTool(String id) async {
    final lease = _detachedLeases[id];
    if (lease == null) return;
    if (!lease.ready) {
      await _abortDetached(lease);
      return;
    }
    await desktopHost.requestDock(id, lease.token);
  }

  void addCustomGroup() {
    final number = settings.customGroups.length + 1;
    settings.customGroups.add(CustomToolGroup(
        id: 'group-$number-${DateTime.now().millisecondsSinceEpoch}',
        name: t('groups.defaultName', {'number': '$number'}),
        toolIds: []));
    scheduleSave();
    notifyListeners();
  }

  void hideTool(String id) {
    if (!settings.hiddenNavigationToolIds.contains(id))
      settings.hiddenNavigationToolIds.add(id);
    scheduleSave();
    notifyListeners();
  }

  void showTool(String id) {
    settings.hiddenNavigationToolIds.remove(id);
    scheduleSave();
    notifyListeners();
  }

  Future<GitStatus> jsonGitStatus() => git.status(paths.jsonVaultDir);

  Future<void> initJsonGit() => updateProtectedJob(() => _initJsonGit());
  Future<void> _initJsonGit() async {
    await persist();
    await _exportVaultFiles();
    await git.init(paths.jsonVaultDir);
    notifyListeners();
  }

  Future<void> commitJsonGit(String message) =>
      updateProtectedJob(() => _commitJsonGit(message));
  Future<void> _commitJsonGit(String message) async {
    await persist();
    await _exportVaultFiles();
    final owned = [
      for (final file in vault.documents.where((item) => item.toolId == 'json'))
        'files/${file.id}.json'
    ];
    await git.commitAll(paths.jsonVaultDir, message, paths: owned);
    notifyListeners();
  }

  Future<GitStatus> noteGitStatus() => git.status(paths.noteVaultDir);

  bool updateRestartBusy = false, updateRestartCommitting = false;
  bool _restartCancelled = false;
  UpdateInstallClient? _installClient;
  int _privateJobs = 0;

  /// Local worker, file dialog/export and credential actions hold a barrier
  /// even after their view is disposed, until the actual future completes.
  Future<void> updateProtectedJob(Future<void> Function() operation) async {
    if (updateRestartBusy || updateTrialMode) return;
    _privateJobs++;
    try {
      await operation();
    } finally {
      _privateJobs--;
      if (!_closed) notifyListeners();
    }
  }

  bool get restartTasksIdle =>
      _privateJobs == 0 &&
      !_maintenanceRunning &&
      !_maintenanceFault &&
      !_checkingUpdate &&
      updateDownloadStatus != UpdateDownloadStatus.downloading &&
      !hardwareBusy &&
      !imageBusy &&
      !_imageRefreshing &&
      !dataOperationBusy &&
      !http.sending &&
      http.activeRequestId.isEmpty &&
      !runtime.running &&
      !translation.translating &&
      _detachedLeases.isEmpty &&
      detachedToolIds.isEmpty &&
      _composingEditors.isEmpty;
  bool get canRestartToInstall =>
      Platform.isMacOS &&
      trustedUpdatesConfigured &&
      updateService is SignedUpdateService &&
      updateResult?.download?.packageType == 'app_zip' &&
      updateResult?.download?.signed == true &&
      updateLocalPath != null &&
      updateDownloadStatus == UpdateDownloadStatus.ready &&
      !updateRestartBusy &&
      !updateTrialMode;
  void cancelUpdateRestart() {
    if (!updateRestartBusy || updateRestartCommitting) return;
    _restartCancelled = true;
    _installClient?.cancel();
    updateNotice =
        _windowText("正在取消安全重启…", "Cancelling safe restart…", "安全な再起動を中止中…");
    notifyListeners();
  }

  /// Only called after the user has explicitly reviewed the restart dialog.
  Future<void> restartToInstall() async {
    if (!canRestartToInstall) return;
    if (!restartTasksIdle) {
      updateNotice = _windowText(
          "请先完成输入法候选文字，归回独立窗口并等待本地任务结束。",
          "Finish marked input, return detached windows, and wait for active jobs.",
          "入力を確定し、別ウィンドウを戻して処理の終了を待ってください。");
      notifyListeners();
      return;
    }
    final candidate = updateResult!.download!,
        latest = updateResult!.latestVersion;
    final path = updateLocalPath!,
        service = updateService as SignedUpdateService;
    updateRestartBusy = true;
    updateRestartCommitting = false;
    _restartCancelled = false;
    updateNotice = _windowText(
        "保存工作区并重新验证签名包…",
        "Saving workspace and verifying signed package…",
        "作業内容を保存し署名済みパッケージを再検証中…");
    notifyListeners();
    UpdateInstallSession? session;
    try {
      // Explicit persist ignores the transient restart overlay; no other
      // view may save/edit while this reservation is active.
      await persist();
      if (storeError != null || _pauseAutosave || !restartTasksIdle)
        throw StateError("Workspace not safely ready");
      if (_restartCancelled) throw StateError("Restart cancelled");
      final client = UpdateInstallClient(paths, service);
      _installClient = client;
      session = await client.prepare(candidate, File(path), latest);
      if (_restartCancelled || !restartTasksIdle) {
        await session.abort();
        throw StateError("Restart cancelled or workspace changed");
      }
      await persist();
      if (storeError != null ||
          _pauseAutosave ||
          _restartCancelled ||
          !restartTasksIdle) {
        await session.abort();
        throw StateError("Workspace not safely ready");
      }
      updateRestartCommitting = true;
      notifyListeners();
      await session.commitAndExitHandoff();
      // Helper still refuses replacement until exact current PID exits.
      final quitting = await desktopHost.performCloseAction('quit');
      if (!quitting)
        throw StateError("Native quit unavailable; application remains open");
      // Native termination normally ends this process immediately. If the
      // OS refuses or stalls, keep edits disabled until the old helper must
      // have timed out waiting for this exact PID, then restore the UI.
      await Future<void>.delayed(const Duration(seconds: 32));
      throw StateError("Restart did not complete; application remains open");
    } catch (error) {
      await session?.abort();
      updateNotice = _restartCancelled
          ? _windowText("已取消，应用保持打开。", "Cancelled; application remains open.",
              "中止しました。アプリは開いたままです。")
          : t("settings.updateError", {"error": "$error"});
    } finally {
      updateRestartBusy = false;
      updateRestartCommitting = false;
      _installClient = null;
      if (!_closed) notifyListeners();
    }
  }

  bool get trustedUpdatesConfigured => updateService.trustedChannelConfigured;
  bool _checkingUpdate = false;
  Future<void> checkForUpdates({bool quiet = false}) async {
    if (updateRestartBusy ||
        _checkingUpdate ||
        updateDownloadStatus == UpdateDownloadStatus.downloading) return;
    _checkingUpdate = true;
    updateResult = null;
    updateLocalPath = null;
    updateDownloadStatus = UpdateDownloadStatus.idle;
    updateNotice = '';
    notifyListeners();
    try {
      final result = await updateService.check(Product.version);
      if (_closed) return;
      updateResult = result;
      if (result.status == UpdateCheckStatus.available &&
          result.download != null) {
        updateDownloadStatus = UpdateDownloadStatus.available;
      } else {
        updateDownloadStatus = UpdateDownloadStatus.idle;
        updateLocalPath = null;
      }
      if (!quiet) {
        updateNotice = switch (result.status) {
          UpdateCheckStatus.unpublished => t('settings.updateUnpublished'),
          UpdateCheckStatus.latest => t('settings.updateLatest'),
          UpdateCheckStatus.available => result.download == null
              ? t('settings.updateNoAsset')
              : t('settings.updateAvailable',
                  {'version': result.latestVersion}),
        };
      }
      if (result.status == UpdateCheckStatus.available &&
          result.download?.signed == true &&
          settings.autoDownloadUpdates) {
        await downloadUpdate();
      }
    } catch (error) {
      updateDownloadStatus = UpdateDownloadStatus.error;
      updateNotice = t('settings.updateError', {'error': '$error'});
    } finally {
      _checkingUpdate = false;
    }
    if (!_closed) notifyListeners();
  }

  Future<void> downloadUpdate() async {
    if (updateRestartBusy ||
        updateDownloadStatus == UpdateDownloadStatus.downloading) return;
    final download = updateResult?.download;
    if (download == null || !download.signed || !trustedUpdatesConfigured) {
      updateNotice = t('settings.updateUnsignedHint');
      notifyListeners();
      return;
    }
    _updateDownloader = UpdateDownloader(
      directory: paths.updatesDir,
      fetcher: updateBytesFetcher,
      revalidate: (candidate) async {
        final service = updateService;
        if (service is! SignedUpdateService)
          throw const FormatException('Independent update service required');
        await service.revalidate(candidate, Product.version);
      },
      opener: updateOpener ?? openLocalPath,
    );
    updateDownloadStatus = UpdateDownloadStatus.downloading;
    updatePercent = 0;
    updateNotice = t('settings.updateDownloading');
    notifyListeners();
    try {
      final file =
          await _updateDownloader!.download(download, onProgress: (progress) {
        updatePercent = progress.percent;
        notifyListeners();
      });
      updateLocalPath = file.path;
      updateDownloadStatus = UpdateDownloadStatus.ready;
      updateNotice = t('settings.updateReadySigned');
    } on UpdateCancelled {
      updateDownloadStatus = UpdateDownloadStatus.available;
      updateLocalPath = null;
      updateNotice = t('settings.updateCancelled');
    } catch (error) {
      updateDownloadStatus = UpdateDownloadStatus.error;
      updateLocalPath = null;
      updateNotice = t('settings.updateError', {'error': '$error'});
    }
    notifyListeners();
  }

  void cancelUpdateDownload() {
    _updateDownloader?.cancel();
  }

  Future<void> openDownloadedUpdate() async {
    final path = updateLocalPath;
    if (path == null ||
        updateResult?.download?.signed != true ||
        !trustedUpdatesConfigured) {
      updateNotice = t('settings.updateNotReady');
      notifyListeners();
      return;
    }
    try {
      final opened = await (_updateDownloader ??
              UpdateDownloader(
                  directory: paths.updatesDir,
                  revalidate: (candidate) async {
                    final service = updateService;
                    if (service is! SignedUpdateService)
                      throw const FormatException(
                          'Independent update service required');
                    await service.revalidate(candidate, Product.version);
                  }))
          .openInstaller(File(path), expected: updateResult?.download);
      updateNotice =
          opened ? t('settings.updateOpened') : t('settings.updateOpenFailed');
    } catch (error) {
      updateDownloadStatus = UpdateDownloadStatus.error;
      updateLocalPath = null;
      updateNotice = t('settings.updateError', {'error': '$error'});
    }
    notifyListeners();
  }

  Future<void> initNoteGit() => updateProtectedJob(() => _initNoteGit());
  Future<void> _initNoteGit() async {
    await persist();
    await _exportNoteFiles();
    await git.init(paths.noteVaultDir);
    notifyListeners();
  }

  Future<void> commitNoteGit(String message) =>
      updateProtectedJob(() => _commitNoteGit(message));
  Future<void> _commitNoteGit(String message) async {
    await persist();
    await _exportNoteFiles();
    final owned = <String>[];
    for (final file
        in vault.documents.where((item) => item.toolId == 'quickNote')) {
      owned.add('${file.id}.md');
      for (final match in RegExp(r'!\[[^\]]*\]\((attachments/[^)]+)\)')
          .allMatches(file.content)) {
        final path = attachments.resolve(file.id, match[1]!);
        if (path != null)
          owned.add('attachments/${file.id}/${path.uri.pathSegments.last}');
      }
    }
    await git.commitAll(paths.noteVaultDir, message, paths: owned);
    notifyListeners();
  }

  Future<void> _exportNoteFiles() async {
    for (final file
        in vault.documents.where((item) => item.toolId == 'quickNote')) {
      await _exportNoteFile(file);
    }
  }

  Future<void> _exportVaultFiles() async {
    for (final file in vault.documents.where((item) => item.toolId == 'json')) {
      await mirror.write('vaults/json/files/${file.id}.json', file.content);
    }
  }

  @override
  void dispose() {
    _closed = true;
    _updateMaintenanceTimer?.cancel();
    for (final lease in _detachedLeases.values) {
      lease.startupTimer?.cancel();
    }
    desktopHost.onDetachedEvent = null;
    final lock = _workspaceLock;
    _workspaceLock = null;
    if (lock != null)
      unawaited(_writeQueue.catchError((_) {}).then((_) => lock.close()));
    cancelImageTask();
    _saveTimer?.cancel();
    if (http.activeRequestId.isNotEmpty)
      httpSender.cancel(http.activeRequestId);
    http.activeRequestId = '';
    http.sending = false;
    translationClient.cancel(translation.requestId);
    if (runtime.requestId.isNotEmpty)
      unawaited(runtimeService.cancel(runtime.requestId));
    super.dispose();
  }
}
