import 'dart:convert';
import 'dart:io';

import '../../app/product.dart';
import '../../core/storage/atomic_file.dart';

class EnvironmentEntry {
  EnvironmentEntry(
      {required this.key, required this.value, this.scope = 'process'});
  final String key;
  String value;
  final String scope;
}

class EnvironmentStore {
  EnvironmentStore(this.file);
  final File file;

  Future<Map<String, String>> readUser() async {
    final type = await FileSystemEntity.type(file.path, followLinks: false);
    if (type == FileSystemEntityType.notFound) return {};
    if (type != FileSystemEntityType.file || await file.length() > 512 * 1024)
      throw const FormatException('Invalid local variables file');
    final json = jsonDecode(await file.readAsString());
    if (json is! Map) return {};
    return {for (final entry in json.entries) '${entry.key}': '${entry.value}'};
  }

  Future<void> writeUser(Map<String, String> values) async {
    await file.parent.create(recursive: true);
    if (values.length > 1000 ||
        values.entries.any((e) =>
            !RegExp(r'^[A-Za-z_][A-Za-z0-9_]{0,127}$').hasMatch(e.key) ||
            e.value.length > 16384))
      throw const FormatException('Invalid local variable or limit exceeded');
    final encoded = const JsonEncoder.withIndent('  ').convert(values);
    if (utf8.encode(encoded).length > 512 * 1024)
      throw const FormatException('Local variables exceed limit');
    await writeAtomicFile(file, encoded);
  }

  Future<List<EnvironmentEntry>> processEntries() async {
    final entries = [
      for (final key in Platform.environment.keys)
        EnvironmentEntry(key: key, value: '[hidden]')
    ]..sort((a, b) => a.key.compareTo(b.key));
    return entries;
  }

  String? processValue(String key) => Platform.environment[key];
  String? runtimeValue(String key) {
    if (key == 'host.name') return Platform.localHostname;
    if (key == 'executable') return Platform.resolvedExecutable;
    for (final entry in runtimeEntries()) {
      if (entry.key == key) return entry.value;
    }
    return null;
  }

  List<EnvironmentEntry> runtimeEntries() {
    return [
      EnvironmentEntry(key: 'product.id', value: Product.id, scope: 'runtime'),
      EnvironmentEntry(
          key: 'product.version', value: Product.version, scope: 'runtime'),
      EnvironmentEntry(
          key: 'product.applicationId',
          value: Product.applicationId,
          scope: 'runtime'),
      EnvironmentEntry(
          key: 'dart.version', value: Platform.version, scope: 'runtime'),
      EnvironmentEntry(
          key: 'os.name', value: Platform.operatingSystem, scope: 'runtime'),
      EnvironmentEntry(
          key: 'os.version',
          value: Platform.operatingSystemVersion,
          scope: 'runtime'),
      EnvironmentEntry(
          key: 'os.locale', value: Platform.localeName, scope: 'runtime'),
      EnvironmentEntry(key: 'host.name', value: '[hidden]', scope: 'runtime'),
      EnvironmentEntry(
          key: 'processors',
          value: '${Platform.numberOfProcessors}',
          scope: 'runtime'),
      EnvironmentEntry(key: 'executable', value: '[hidden]', scope: 'runtime'),
    ];
  }
}
