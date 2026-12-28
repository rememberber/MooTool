import 'dart:ui' as ui;
import 'package:flutter/material.dart';
import 'quiet_canvas.dart';
import 'theme.dart';

/// Full-workspace vector backdrop. Deliberately no blur or animation.
class QuietBackdrop extends StatelessWidget {
  const QuietBackdrop({super.key});
  @override
  Widget build(BuildContext context) {
    final tokens = tokensOf(context);
    if (!appearanceOf(context).quietTextures) return const SizedBox.expand();
    return IgnorePointer(
        child: CustomPaint(
      painter: QuietCanvas(
          dark: Theme.of(context).brightness == Brightness.dark,
          focus: false,
          isSurface: false,
          base: tokens.workspace),
    ));
  }
}

/// Clip a single short strip or transient overlay. Never apply this to a full
/// scrolling text editor, avoiding expensive whole-canvas blur.
class FrostSurface extends StatelessWidget {
  const FrostSurface(
      {super.key, required this.child, this.radius = 0, this.sigma = 12});
  final Widget child;
  final double radius, sigma;
  @override
  Widget build(BuildContext context) {
    if (!appearanceOf(context).frostedSurfaces) return child;
    final filter = BackdropFilter(
        filter: ui.ImageFilter.blur(sigmaX: sigma, sigmaY: sigma),
        child: child);
    return radius == 0
        ? ClipRect(child: filter)
        : ClipRRect(borderRadius: BorderRadius.circular(radius), child: filter);
  }
}

/// Readable high-opacity content with optional original vector margin engraving.
class QuietPanel extends StatelessWidget {
  const QuietPanel(
      {super.key,
      required this.child,
      this.motif = QuietMotif.none,
      this.radius = 16});
  final Widget child;
  final QuietMotif motif;
  final double radius;
  @override
  Widget build(BuildContext context) {
    final t = tokensOf(context), a = appearanceOf(context);
    final base =
        a.frostedSurfaces ? t.surface.withValues(alpha: .96) : t.surface;
    final dark = Theme.of(context).brightness == Brightness.dark;
    return Container(
      decoration: BoxDecoration(
          border: Border.all(color: t.border.withValues(alpha: .82)),
          borderRadius: BorderRadius.circular(radius),
          boxShadow: dark
              ? const []
              : [
                  BoxShadow(
                      color: Colors.black.withValues(alpha: .045),
                      blurRadius: 14,
                      offset: const Offset(0, 4))
                ]),
      child: ClipRRect(
          borderRadius: BorderRadius.circular(radius),
          child: a.quietTextures
              ? CustomPaint(
                  painter: QuietCanvas(
                      dark: dark,
                      focus: true,
                      isSurface: true,
                      base: base,
                      motif: motif),
                  child: child)
              : ColoredBox(color: base, child: child)),
    );
  }
}
