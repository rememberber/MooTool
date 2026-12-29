import 'package:flutter/services.dart';

class DesktopCapabilities {
  DesktopCapabilities(
      {this.preventDisplaySleep = false,
      this.screenshot = false,
      this.screenColor = false,
      this.tray = false,
      this.clipboardImage = false,
      this.detachedEditors = false});
  final bool preventDisplaySleep;
  final bool screenshot;
  final bool screenColor;
  final bool tray;
  final bool clipboardImage;
  final bool detachedEditors;
}

abstract class DesktopHost {
  void Function()? onCloseRequested;
  void Function(String action)? onTrayAction;
  Future<bool> Function(Map<String, Object?> event)? onDetachedEvent;
  Future<bool> openDetached(Map<String, Object?> session);
  Future<bool> requestDock(String id, String token);
  Future<bool> focusDetached(String id, String token);
  Future<bool> abortDetached(String id, String token);

  Future<DesktopCapabilities> capabilities();
  Future<bool> setPreventDisplaySleep(bool enabled);
  Future<Uint8List?> captureScreenRegion();
  Future<String?> pickScreenColor();
  Future<Uint8List?> readClipboardImage();
  Future<bool> applyWindowPolicy({
    required String closeBehavior,
    required bool trayEnabled,
    required bool startMaximized,
  });
  Future<bool> performCloseAction(String action);
}

class ChannelDesktopHost implements DesktopHost {
  ChannelDesktopHost() {
    _listenIfPossible();
  }

  static const channel =
      MethodChannel('com.rememberber.mootool.next.flutter/desktop');

  bool _listening = false;

  @override
  void Function()? onCloseRequested;

  void _listenIfPossible() {
    if (_listening) return;
    if (!_channelReady) return;
    _listening = true;
    channel.setMethodCallHandler((call) async {
      if (call.method == 'closeRequested') {
        onCloseRequested?.call();
      } else if (call.method == 'trayAction') {
        onTrayAction?.call('${call.arguments ?? ''}');
      }
      if (call.method == 'detachedEvent' && call.arguments is Map) {
        try {
          return await onDetachedEvent
                  ?.call(Map<String, Object?>.from(call.arguments as Map)) ??
              false;
        } catch (_) {
          return false;
        }
      }
      return null;
    });
  }

  @override
  void Function(String action)? onTrayAction;

  @override
  Future<bool> Function(Map<String, Object?>)? onDetachedEvent;
  @override
  Future<bool> openDetached(Map<String, Object?> session) async =>
      await _invoke<bool>('openDetached', session) ?? false;
  @override
  Future<bool> requestDock(String id, String token) async =>
      await _invoke<bool>('requestDock', {'id': id, 'token': token}) ?? false;
  @override
  Future<bool> focusDetached(String id, String token) async =>
      await _invoke<bool>('focusDetached', {'id': id, 'token': token}) ?? false;
  @override
  Future<bool> abortDetached(String id, String token) async =>
      await _invoke<bool>('abortDetached', {'id': id, 'token': token}) ?? false;
  bool get _channelReady {
    try {
      ServicesBinding.instance.defaultBinaryMessenger;
      return true;
    } on Object {
      return false;
    }
  }

  Future<T?> _invoke<T>(String method, [dynamic arguments]) async {
    if (!_channelReady) return null;
    try {
      return await channel.invokeMethod<T>(method, arguments);
    } on MissingPluginException {
      return null;
    } on PlatformException {
      return null;
    }
  }

  @override
  Future<DesktopCapabilities> capabilities() async {
    final raw = await _invoke<Map<Object?, Object?>>('capabilities');
    if (raw == null) return DesktopCapabilities();
    return DesktopCapabilities(
      preventDisplaySleep: raw['preventDisplaySleep'] == true,
      screenshot: raw['screenshot'] == true,
      screenColor: raw['screenColor'] == true,
      tray: raw['tray'] == true,
      clipboardImage: raw['clipboardImage'] == true,
      detachedEditors: raw['detachedEditors'] == true,
    );
  }

  @override
  Future<bool> setPreventDisplaySleep(bool enabled) async {
    return await _invoke<bool>('setPreventDisplaySleep', enabled) ?? false;
  }

  @override
  Future<Uint8List?> captureScreenRegion() async {
    return _invoke<Uint8List>('captureScreenRegion');
  }

  @override
  Future<String?> pickScreenColor() async {
    return _invoke<String>('pickScreenColor');
  }

  @override
  Future<Uint8List?> readClipboardImage() async {
    return _invoke<Uint8List>('readClipboardImage');
  }

  @override
  Future<bool> applyWindowPolicy({
    required String closeBehavior,
    required bool trayEnabled,
    required bool startMaximized,
  }) async {
    _listenIfPossible();
    return await _invoke<bool>('applyWindowPolicy', {
          'closeBehavior': closeBehavior,
          'trayEnabled': trayEnabled,
          'startMaximized': startMaximized,
        }) ??
        false;
  }

  @override
  Future<bool> performCloseAction(String action) async {
    return await _invoke<bool>('performCloseAction', action) ?? false;
  }
}

class MemoryDesktopHost implements DesktopHost {
  MemoryDesktopHost(
      {this.sleepWorks = true,
      this.screenshotBytes,
      this.pickedColor,
      this.clipboardBytes,
      this.trayWorks = true,
      DesktopCapabilities? caps})
      : caps = caps ??
            DesktopCapabilities(
                preventDisplaySleep: true,
                screenshot: true,
                screenColor: true,
                tray: true,
                clipboardImage: true);

  bool sleepWorks;
  bool sleepHeld = false;
  Uint8List? screenshotBytes;
  String? pickedColor;
  Uint8List? clipboardBytes;
  bool trayWorks;
  DesktopCapabilities caps;
  String closeBehavior = 'ask';
  bool trayEnabled = true;
  bool startMaximized = false;
  bool windowHidden = false;
  bool windowMaximized = false;
  String? lastCloseAction;

  @override
  void Function()? onCloseRequested;

  @override
  void Function(String action)? onTrayAction;

  @override
  Future<DesktopCapabilities> capabilities() async => DesktopCapabilities(
        preventDisplaySleep: caps.preventDisplaySleep,
        screenshot: caps.screenshot,
        screenColor: caps.screenColor,
        tray: trayEnabled && trayWorks,
        clipboardImage: caps.clipboardImage,
        detachedEditors: caps.detachedEditors,
      );

  @override
  Future<bool> setPreventDisplaySleep(bool enabled) async {
    if (!sleepWorks) return false;
    sleepHeld = enabled;
    return true;
  }

  @override
  Future<Uint8List?> captureScreenRegion() async => screenshotBytes;

  @override
  Future<String?> pickScreenColor() async => pickedColor;

  @override
  Future<Uint8List?> readClipboardImage() async => clipboardBytes;

  @override
  Future<bool> applyWindowPolicy({
    required String closeBehavior,
    required bool trayEnabled,
    required bool startMaximized,
  }) async {
    this.closeBehavior = closeBehavior;
    this.trayEnabled = trayEnabled && trayWorks;
    this.startMaximized = startMaximized;
    if (startMaximized) windowMaximized = true;
    return true;
  }

  @override
  Future<bool> performCloseAction(String action) async {
    lastCloseAction = action;
    windowHidden = action == 'hide';
    return action != 'cancel';
  }

  @override
  Future<bool> Function(Map<String, Object?>)? onDetachedEvent;
  final Map<String, Map<String, Object?>> detachedSessions = {};
  @override
  Future<bool> openDetached(Map<String, Object?> session) async {
    if (!caps.detachedEditors) return false;
    detachedSessions[session['id'] as String] = Map.of(session);
    return true;
  }

  @override
  Future<bool> requestDock(String id, String token) async =>
      detachedSessions[id]?['token'] == token;
  @override
  Future<bool> focusDetached(String id, String token) async =>
      detachedSessions[id]?['token'] == token;
  @override
  Future<bool> abortDetached(String id, String token) async {
    if (detachedSessions[id]?['token'] != token) return false;
    detachedSessions.remove(id);
    return true;
  }

  Future<bool> emitDetached(Map<String, Object?> event) async =>
      await onDetachedEvent?.call(event) ?? false;
  void simulateCloseRequested() => onCloseRequested?.call();
}
