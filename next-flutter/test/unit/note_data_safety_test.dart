import 'dart:async';
import 'dart:io';
import 'dart:typed_data';
import 'package:flutter_test/flutter_test.dart';
import 'package:mootool_next_flutter/app/app_controller.dart';
import 'package:mootool_next_flutter/app/app_paths.dart';
import 'package:mootool_next_flutter/core/desktop/desktop_host.dart';
import 'package:mootool_next_flutter/features/quick_note/note_attachments.dart';

class DelayedClipboardHost extends MemoryDesktopHost {
  final pending = Completer<Uint8List?>();
  @override
  Future<Uint8List?> readClipboardImage() => pending.future;
}

void main() {
  test(
      'save keeps undo image bytes, new note is blank and repeat selection never loses edits',
      () async {
    final dir = Directory.systemTemp.createTempSync('mootool-note-safe-');
    final c = AppController(AppPaths(dir), desktopHost: MemoryDesktopHost());
    addTearDown(() {
      c.dispose();
      if (dir.existsSync()) dir.deleteSync(recursive: true);
    });
    await c.load();
    c.setNoteText('first');
    final first = c.createNoteDocument(name: 'first.md');
    final image = await c.attachments
        .importBytes(first, name: 'shot (1).png', bytes: [1, 2, 3]);
    expect(image, 'attachments/shot__1_.png');
    c.setNoteText('![shot]($image)');
    c.saveNoteDocument();
    c.setNoteText('without attachment');
    c.saveNoteDocument();
    await c.persist();
    expect(c.attachments.resolve(first, image)?.readAsBytesSync(), [1, 2, 3]);
    expect(c.note.document.undo(), true);
    expect(c.note.document.text, '![shot]($image)');
    c.openNoteDocument(first);
    expect(c.note.document.text, '![shot]($image)');
    final second = c.newBlankNote();
    expect(c.note.document.text, '');
    expect(second, isNot(first));
    c.setNoteText('second');
    c.openNoteDocument(first);
    expect(c.note.document.text, '![shot]($image)');
    expect(c.attachments.resolve(first, image), isNotNull);
    c.openNoteDocument(second);
    expect(c.note.document.text, 'second');
    await c.persist();
  });

  test('duplicated note has its own attachments and preserves original',
      () async {
    final dir = Directory.systemTemp.createTempSync('mootool-note-duplicate-');
    final c = AppController(AppPaths(dir), desktopHost: MemoryDesktopHost());
    addTearDown(() {
      c.dispose();
      if (dir.existsSync()) dir.deleteSync(recursive: true);
    });
    await c.load();
    final first = c.createNoteDocument(name: 'first.md');
    final image =
        await c.attachments.importBytes(first, name: 'a.png', bytes: [1, 2, 3]);
    c.setNoteText('![a]($image)');
    c.saveNoteDocument();
    final copy = await c.duplicateNoteDocument(first);
    expect(copy, isNotNull);
    expect(copy, isNot(first));
    expect(c.attachments.resolve(copy!, image)?.readAsBytesSync(), [1, 2, 3]);
    expect(c.attachments.resolve(first, image)?.readAsBytesSync(), [1, 2, 3]);
    c.openNoteDocument(copy);
    expect(c.note.document.text, '![a]($image)');
    await c.persist();
  });

  test('delayed clipboard cannot insert into a newly selected note', () async {
    final dir = Directory.systemTemp.createTempSync('mootool-note-clipboard-');
    final host = DelayedClipboardHost();
    final c = AppController(AppPaths(dir), desktopHost: host);
    addTearDown(() {
      c.dispose();
      if (dir.existsSync()) dir.deleteSync(recursive: true);
    });
    await c.load();
    c.setNoteText('first');
    final first = c.createNoteDocument(name: 'first.md');
    final second = c.newBlankNote();
    c.setNoteText('second');
    final pending = c.pasteNoteImageFromClipboard();
    c.openNoteDocument(first);
    host.pending
        .complete(Uint8List.fromList([137, 80, 78, 71, 13, 10, 26, 10]));
    await pending;
    expect(c.note.document.text, 'first');
    expect(c.note.notice, c.t('note.attachmentChanged'));
    c.openNoteDocument(second);
    expect(c.note.document.text, 'second');
    await c.persist();
  });

  test(
      'attachment confinement rejects unsafe owners and links and guarantees new names',
      () async {
    final dir = Directory.systemTemp.createTempSync('mootool-att-safe-');
    addTearDown(() => dir.deleteSync(recursive: true));
    final store = NoteAttachmentStore(dir);
    final reference =
        await store.importBytes('first', name: 'a.png', bytes: [1]);
    final second = await store.importBytes('first', name: 'a.png', bytes: [2]);
    expect(reference, isNot(second));
    expect(store.resolve('first', reference)?.readAsBytesSync(), [1]);
    expect(store.resolve('first', second)?.readAsBytesSync(), [2]);
    expect(store.resolve('..', reference), isNull);
    expect(() => store.directoryFor('..'), throwsFormatException);
    final other = File('${dir.path}/outside.png')..writeAsBytesSync([9]);
    final link = Link('${store.directoryFor('first').path}/link.png')
      ..createSync(other.path);
    expect(store.resolve('first', 'attachments/link.png'), isNull);
    await expectLater(
        store.importFile('first', File(link.path)), throwsFormatException);
    final linkedDir = Link('${dir.path}/attachments/linked')
      ..createSync(dir.path);
    await expectLater(
        store.importBytes('linked', name: 'outside.png', bytes: [0]),
        throwsFormatException);
    expect(linkedDir.existsSync(), true);
    expect(other.readAsBytesSync(), [9]);
  });
}
