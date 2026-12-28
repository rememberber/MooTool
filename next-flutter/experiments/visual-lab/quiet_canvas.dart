import 'dart:math' as math;
import 'package:flutter/material.dart';

/// A quiet, tactile backdrop: a tonal wash, fading graph-paper squares,
/// and restrained botanical line work. Pure vector art; no assets or animation.
/// Paints behind content, never intercepts input or adds semantic noise.
enum QuietMotif { sprig, moth, both, none }

class QuietCanvas extends CustomPainter {
  const QuietCanvas({
    required this.dark,
    required this.focus,
    required this.isSurface,
    required this.base,
    this.motif = QuietMotif.both,
  });

  final bool dark;
  final bool focus;
  final bool isSurface;
  final Color base;
  final QuietMotif motif;

  @override
  void paint(Canvas canvas, Size size) {
    if (size.isEmpty) return;
    final rect = Offset.zero & size;
    canvas.save();
    canvas.clipRect(rect);
    final moss = dark ? const Color(0xFF91B1A2) : const Color(0xFF7F9370);
    final ochre = dark ? const Color(0xFFE3B86D) : const Color(0xFFAA8151);
    final cool = dark ? const Color(0xFF698EAD) : const Color(0xFF7796A7);
    canvas.drawRect(
      rect,
      Paint()
        ..shader = LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [
            Color.alphaBlend(
                cool.withValues(alpha: isSurface ? .025 : .075), base),
            base,
            Color.alphaBlend(
                moss.withValues(alpha: isSurface ? .045 : .06), base),
            Color.alphaBlend(
                ochre.withValues(alpha: isSurface ? .018 : .035), base),
          ],
          stops: const [0, .42, .82, 1],
        ).createShader(rect),
    );

    // The editor has no graticule: long sessions deserve an uncluttered
    // reading surface. Only the surrounding workspace suggests graph paper.
    if (!isSurface) {
      final spacing = focus ? 32.0 : 24.0;
      final grid = Paint()
        ..strokeWidth = .55
        ..shader = LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [
            moss.withValues(alpha: dark ? .12 : .13),
            moss.withValues(alpha: dark ? .035 : .035),
            ochre.withValues(alpha: dark ? .08 : .085),
          ],
          stops: const [0, .56, 1],
        ).createShader(rect);
      for (var x = spacing / 2; x < size.width; x += spacing) {
        canvas.drawLine(Offset(x, 0), Offset(x, size.height), grid);
      }
      for (var y = spacing / 2; y < size.height; y += spacing) {
        canvas.drawLine(Offset(0, y), Offset(size.width, y), grid);
      }
      final tile = Paint();
      for (var i = 0; i < math.min(14, (size.width / spacing).floor()); i++) {
        final x = size.width - (i + 1.5) * spacing;
        for (var j = 0; j < 5; j++) {
          if ((i * 7 + j * 11) % 9 > 2) continue;
          tile.color = moss.withValues(
            alpha: (1 - i / 14) * (1 - j / 5) * (dark ? .065 : .075),
          );
          canvas.drawRect(
              Rect.fromLTWH(x, j * spacing + spacing / 2, spacing, spacing),
              tile);
        }
      }
    }

    // A single leaf sprig and a tiny moth in the lower-right margin.
    // Ink stays low contrast, and the design scales down rather than
    // occupying an editor's narrow working area.
    if (isSurface &&
        motif != QuietMotif.none &&
        size.width >= 300 &&
        size.height >= 260) {
      final ink = moss.withValues(alpha: dark ? .16 : .17);
      final detail = ochre.withValues(alpha: dark ? .115 : .14);
      final width = math.min(196.0, size.width * .30);
      final height = width * .98;
      canvas.save();
      canvas.translate(size.width - width - 13, size.height - height - 35);
      canvas.scale(width / 180, height / 172);
      if (motif == QuietMotif.sprig || motif == QuietMotif.both) {
        _sprig(canvas, ink, detail);
      }
      if (motif == QuietMotif.both) _moth(canvas, detail);
      if (motif == QuietMotif.moth) {
        canvas.translate(94, 82);
        canvas.scale(1.1);
        _moth(canvas, ink);
      }
      canvas.restore();
    }
    canvas.restore();
  }

  static void _sprig(Canvas c, Color ink, Color detail) {
    final pen = Paint()
      ..color = ink
      ..style = PaintingStyle.stroke
      ..strokeWidth = .9
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round;
    final stem = Path()
      ..moveTo(149, 172)
      ..cubicTo(127, 143, 111, 107, 101, 77)
      ..cubicTo(94, 56, 89, 30, 85, 6);
    c.drawPath(stem, pen);

    // Varied leaf silhouettes and understated veins, drawn as one coherent
    // stem rather than a repeated stock icon.
    void leaf(Offset root, Offset tip, Offset left, Offset right) {
      final p = Path()
        ..moveTo(root.dx, root.dy)
        ..quadraticBezierTo(left.dx, left.dy, tip.dx, tip.dy)
        ..quadraticBezierTo(right.dx, right.dy, root.dx, root.dy);
      c.drawPath(p, pen);
      final vein = Path()
        ..moveTo(root.dx, root.dy)
        ..quadraticBezierTo(
            (root.dx + tip.dx) / 2, (root.dy + tip.dy) / 2 - 2, tip.dx, tip.dy);
      c.drawPath(vein, pen..strokeWidth = .58);
      pen.strokeWidth = .9;
    }

    leaf(const Offset(96, 57), const Offset(48, 18), const Offset(55, 61),
        const Offset(92, 20));
    leaf(const Offset(101, 76), const Offset(141, 26), const Offset(99, 34),
        const Offset(153, 66));
    leaf(const Offset(112, 105), const Offset(53, 73), const Offset(72, 122),
        const Offset(108, 69));
    leaf(const Offset(121, 125), const Offset(166, 78), const Offset(124, 78),
        const Offset(173, 122));
    leaf(const Offset(135, 150), const Offset(79, 120), const Offset(102, 166),
        const Offset(129, 119));
    final bud = Paint()
      ..color = detail
      ..style = PaintingStyle.stroke
      ..strokeWidth = .75;
    c.drawOval(const Rect.fromLTWH(81, 0, 7, 16), bud);
    c.drawCircle(const Offset(85, 4), 1.1, Paint()..color = detail);

    final twig = Path()
      ..moveTo(152, 172)
      ..quadraticBezierTo(161, 139, 179, 123)
      ..moveTo(161, 147)
      ..quadraticBezierTo(154, 131, 153, 116)
      ..moveTo(165, 141)
      ..quadraticBezierTo(176, 143, 180, 136);
    c.drawPath(twig, bud);
  }

  static void _moth(Canvas c, Color ink) {
    final pen = Paint()
      ..color = ink
      ..style = PaintingStyle.stroke
      ..strokeWidth = .8
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round;
    c.save();
    c.translate(36, 38);
    c.rotate(-.32);
    final wings = Path()
      ..moveTo(0, 0)
      ..cubicTo(-8, -19, -23, -19, -23, -7)
      ..cubicTo(-24, 4, -11, 10, 0, 2)
      ..cubicTo(-18, 17, -5, 24, 0, 7)
      ..cubicTo(6, 24, 19, 17, 0, 2)
      ..cubicTo(11, 10, 24, 4, 23, -7)
      ..cubicTo(23, -19, 8, -19, 0, 0);
    c.drawPath(wings, pen);
    c.drawLine(const Offset(0, -2), const Offset(0, 10), pen);
    c.drawPath(
        Path()
          ..moveTo(0, -2)
          ..quadraticBezierTo(-4, -10, -7, -10),
        pen);
    c.drawPath(
        Path()
          ..moveTo(0, -2)
          ..quadraticBezierTo(4, -10, 7, -10),
        pen);
    c.restore();
  }

  @override
  bool shouldRepaint(covariant QuietCanvas old) =>
      old.dark != dark ||
      old.focus != focus ||
      old.isSurface != isSurface ||
      old.base != base ||
      old.motif != motif;
}
