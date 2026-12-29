import 'package:flutter/material.dart';

import '../app/settings.dart';
import 'theme.dart';

String studioText(AppLanguage language, String zh, String en, String ja) =>
    switch (language) {
      AppLanguage.zhCN => zh,
      AppLanguage.enUS => en,
      AppLanguage.jaJP => ja,
    };

Duration studioMotion(BuildContext context, [int ms = 160]) =>
    (MediaQuery.disableAnimationsOf(context) ||
            WidgetsBinding
                .instance.platformDispatcher.accessibilityFeatures.reduceMotion)
        ? Duration.zero
        : Duration(milliseconds: ms);

/// The signature: two measured rings and a single registration mark.
class StudioMark extends StatelessWidget {
  const StudioMark({super.key, this.size = 48});
  final double size;
  @override
  Widget build(BuildContext context) {
    final tokens = tokensOf(context);
    return ExcludeSemantics(
      child: SizedBox.square(
        dimension: size,
        child: CustomPaint(
          painter: _StudioMarkPainter(tokens.accent, tokens.border),
        ),
      ),
    );
  }
}

class _StudioMarkPainter extends CustomPainter {
  const _StudioMarkPainter(this.accent, this.border);
  final Color accent, border;
  @override
  void paint(Canvas canvas, Size size) {
    final center = Offset(size.width * .5, size.height * .5);
    final unit = size.shortestSide / 48;
    final line = Paint()
      ..color = border
      ..strokeWidth = unit
      ..style = PaintingStyle.stroke;
    canvas.drawCircle(center, unit * 19, line);
    canvas.drawCircle(center, unit * 11, line..color = accent);
    canvas.drawLine(
      Offset(center.dx - 22 * unit, center.dy),
      Offset(center.dx + 22 * unit, center.dy),
      line..color = border,
    );
    canvas.drawCircle(center, 3 * unit, Paint()..color = accent);
    canvas.drawCircle(
      Offset(center.dx + 19 * unit, center.dy),
      2 * unit,
      Paint()..color = accent,
    );
  }

  @override
  bool shouldRepaint(covariant _StudioMarkPainter oldDelegate) =>
      oldDelegate.accent != accent || oldDelegate.border != border;
}

class StudioAction extends StatelessWidget {
  const StudioAction({
    super.key,
    required this.label,
    required this.icon,
    required this.onPressed,
    this.detail,
  });
  final String label;
  final String? detail;
  final IconData icon;
  final VoidCallback onPressed;

  @override
  Widget build(BuildContext context) {
    final t = tokensOf(context);
    return Material(
      color: t.surface,
      shape: RoundedRectangleBorder(
        side: BorderSide(color: t.border),
        borderRadius: BorderRadius.circular(12),
      ),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onPressed,
        focusColor: t.accent.withValues(alpha: .12),
        hoverColor: t.accent.withValues(alpha: .06),
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Row(
            children: [
              Container(
                width: 36,
                height: 36,
                decoration: BoxDecoration(
                  color: t.accent.withValues(alpha: .09),
                  borderRadius: BorderRadius.circular(9),
                ),
                child: Icon(icon, color: t.accent, size: 20),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      label,
                      style: Theme.of(context)
                          .textTheme
                          .titleSmall
                          ?.copyWith(fontWeight: FontWeight.w600),
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                    ),
                    if (detail != null) ...[
                      const SizedBox(height: 4),
                      Text(
                        detail!,
                        style: Theme.of(context)
                            .textTheme
                            .bodySmall
                            ?.copyWith(color: t.textSecondary, height: 1.4),
                        maxLines: 3,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ],
                  ],
                ),
              ),
              const SizedBox(width: 8),
              Icon(Icons.arrow_outward, size: 15, color: t.textSecondary),
            ],
          ),
        ),
      ),
    );
  }
}

class StudioEmpty extends StatelessWidget {
  const StudioEmpty({
    super.key,
    required this.icon,
    required this.title,
    required this.detail,
    this.action,
  });
  final IconData icon;
  final String title, detail;
  final Widget? action;
  @override
  Widget build(BuildContext context) {
    final t = tokensOf(context);
    return Center(
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(24),
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 400),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Container(
                width: 58,
                height: 58,
                decoration: BoxDecoration(
                  color: t.accent.withValues(alpha: .09),
                  borderRadius: BorderRadius.circular(15),
                ),
                child: Icon(icon, color: t.accent, size: 26),
              ),
              const SizedBox(height: 18),
              Text(
                title,
                textAlign: TextAlign.center,
                style: Theme.of(context)
                    .textTheme
                    .titleLarge
                    ?.copyWith(fontWeight: FontWeight.w600),
              ),
              const SizedBox(height: 8),
              Text(
                detail,
                textAlign: TextAlign.center,
                style: TextStyle(color: t.textSecondary, height: 1.5),
              ),
              if (action != null) ...[const SizedBox(height: 18), action!],
            ],
          ),
        ),
      ),
    );
  }
}
