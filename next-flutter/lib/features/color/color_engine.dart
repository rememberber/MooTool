import 'dart:convert';
import 'dart:math' as math;

class RgbColor {
  const RgbColor({required this.r, required this.g, required this.b});
  final int r;
  final int g;
  final int b;
  Map<String, int> toJson() => {'r': r, 'g': g, 'b': b};
  @override
  bool operator ==(Object other) =>
      other is RgbColor && other.r == r && other.g == g && other.b == b;
  @override
  int get hashCode => Object.hash(r, g, b);
}

class ColorTheme {
  const ColorTheme(
      {required this.id, required this.main, required this.shades});
  final String id;
  final List<String> main;
  final List<List<String>> shades;
}

const standardColors = [
  '#C00000',
  '#FF0000',
  '#FFC000',
  '#FFFF00',
  '#92D050',
  '#00B050',
  '#00B0F0',
  '#0070C0',
  '#002060',
  '#7030A0'
];

const colorThemesJson =
    r'[{"id":"default","main":["#000000","#FFFFFF","#880015","#ED1C24","#FF7F27","#FFF200","#22B14C","#00A2E8","#3F48CC","#A349A4"],"shades":[["#808080","#595959","#404040","#262626","#0D0D0D"],["#F2F2F2","#D9D9D9","#BFBFBF","#A6A6A6","#808080"],["#E7B9C0","#CF7C89","#B84A5B","#660010","#44000A"],["#FBCFD0","#F8A1A4","#F47378","#B21016","#77070B"],["#FFE5D4","#FFCCA9","#FFB27D","#BF5B16","#803A0A"],["#FFFCCC","#FFFA99","#FFF766","#BFB500","#807900"],["#C8EFD4","#98E0AD","#6BD089","#138535","#085820"],["#C8EBFA","#94D8F6","#60C5F1","#007AAE","#005174"],["#D3D5F5","#AAAEEB","#8389E0","#232B99","#101566"],["#EDD3ED","#DAAADB","#C785C8","#7A297B","#511252"]]},{"id":"theme1","main":["#FFFFFF","#000000","#1F497D","#EEECE1","#4F81BD","#C0504D","#9BBB59","#8064A2","#4BACC6","#F79646"],"shades":[["#F2F2F2","#D9D9D9","#BFBFBF","#A6A6A6","#808080"],["#808080","#595959","#404040","#262626","#0D0D0D"],["#C3D2E5","#8EA9CB","#6185B1","#11345E","#08203E"],["#D6D1B6","#B2AA7E","#776D38","#3C350E","#181502"],["#D6E3F2","#B0C8E5","#8CAED7","#2D598E","#14365F"],["#F2D6D5","#E6B0AF","#D98D8B","#902E2B","#601513"],["#E9F1D8","#D4E4B4","#C0D693","#6F8C32","#465D16"],["#E2DAEC","#C8B9DA","#AE99C7","#553879","#321951"],["#D6EEF4","#AEDCE8","#8BCCDD","#2A7E95","#135263"],["#FDE9D9","#FCD4B4","#FABF8F","#B96927","#7C4212"]]},{"id":"theme2","main":["#FFFFFF","#000000","#69676D","#C9C2D1","#CEB966","#9CB084","#6BB1C9","#6585CF","#7E6BC9","#A379BB"],"shades":[["#F2F2F2","#D9D9D9","#BFBFBF","#A6A6A6","#808080"],["#808080","#595959","#404040","#262626","#0D0D0D"],["#E0E0E2","#C2C1C5","#A3A1A7","#423A52","#231A36"],["#AB9DBC","#846D9D","#4A3068","#1F0C34","#0B0215"],["#F5F0DC","#EBE1BC","#E2D49E","#9B873A","#67571A"],["#EAEFE3","#D5DFC9","#C2D0B1","#6A844A","#3F5821"],["#DDEEF4","#BDDEE9","#A0CFDF","#3C8097","#1B5164"],["#DCE3F5","#BCCAEC","#9DB2E2","#39569B","#193168"],["#E2DDF4","#C6BDE9","#ADA0DF","#4F3C97","#291B64"],["#EBE0F1","#D8C4E4","#C6A9D6","#72448C","#461E5D"]]},{"id":"theme3","main":["#FFFFFF","#000000","#323232","#E3DED1","#F07F09","#9F2936","#1B587C","#4E8542","#604878","#C19859"],"shades":[["#F2F2F2","#D9D9D9","#BFBFBF","#A6A6A6","#808080"],["#808080","#595959","#404040","#262626","#0D0D0D"],["#D6D6D6","#ADADAD","#848484","#262626","#191919"],["#CCC2A9","#AA9B75","#716034","#392D0D","#171102"],["#FCE4CB","#F9CA99","#F6B168","#B45E05","#783E02"],["#ECC9CD","#D999A0","#C56D77","#771722","#500A12"],["#C1D8E5","#8BB3CB","#5D91B0","#0F405D","#07293E"],["#D4E7D0","#ACCEA4","#89B67F","#306425","#1A4311"],["#DBD2E4","#B9A9C9","#9984AE","#41285A","#27123C"],["#F3E9D9","#E6D2B4","#DABE94","#916C32","#604316"]]},{"id":"theme4","main":["#FFFFFF","#000000","#646B86","#C5D1D7","#D16349","#CCB400","#8CADAE","#8C7B70","#8FB08C","#D19049"],"shades":[["#F2F2F2","#D9D9D9","#BFBFBF","#A6A6A6","#808080"],["#808080","#595959","#404040","#262626","#0D0D0D"],["#DBDEE7","#BABECF","#9AA0B6","#394265","#192243"],["#9FB6C1","#6F90A1","#31586C","#0C2836","#020F16"],["#F6DCD6","#EDBBAF","#E39B8A","#9D3F29","#682312"],["#F5EFC4","#EBE08D","#E0D05A","#998700","#665A00"],["#E6EFEF","#CEDEDF","#B6CDCE","#4E8082","#235557"],["#E8E2DF","#D1C7C0","#BAACA4","#69503F","#462D1C"],["#E6EFE5","#CEDFCD","#B9D0B6","#53844F","#275823"],["#F6E7D6","#EDD0AF","#E3B98A","#9D6629","#683F12"]]},{"id":"theme5","main":["#FFFFFF","#000000","#464646","#DEF5FA","#2DA2BF","#DA1F28","#EB641B","#39639D","#474B78","#7D3C4A"],"shades":[["#F2F2F2","#D9D9D9","#BFBFBF","#A6A6A6","#808080"],["#808080","#595959","#404040","#262626","#0D0D0D"],["#DADADA","#B5B5B5","#909090","#353535","#232323"],["#B4D9E1","#7DB0BB","#37717D","#0E353E","#021519"],["#CDEBF2","#9FD7E5","#75C5D9","#19788F","#0B4F60"],["#F8CDD0","#F09EA2","#E97177","#A31118","#6D080D"],["#FBDECF","#F7BEA0","#F39F72","#B0480F","#752D07"],["#CDDAEB","#A1B8D8","#7999C4","#204476","#0E294F"],["#D1D3E4","#A8ABC9","#8387AE","#282C5A","#12153C"],["#E5CDD2","#CBA1AA","#B17A86","#5E222F","#3E0F19"]]},{"id":"china","main":["#FFFEF9","#3D3B4F","#9D2933","#FF461F","#C91F37","#CA6924","#F0C239","#789262","#177CB0","#815463"],"shades":[["#FFFEFD","#FFFEF9","#FFF8EF","#FFF2E5","#FFE8D5"],["#D5D4DC","#ACABB9","#828190","#59576C","#3D3B4F"],["#EBD4D6","#D7A9AD","#C37E84","#AF535C","#7A1E26"],["#FFE2D9","#FFBFAD","#FF9C81","#FF7955","#CC2E08"],["#F2D0D4","#E5A1A9","#D8727E","#B83D4D","#8F1525"],["#F5E6D9","#EBCCB3","#E1B28D","#C48542","#8F5118"],["#FCF3D4","#F8E7A9","#F4DB7E","#D9AE2A","#A67E15"],["#E5EDE0","#CBDBC1","#B1C9A2","#93A97E","#5A7348"],["#D5EBF4","#ABDAEA","#81C9E0","#45A8CC","#0E5F85"],["#E5D8DD","#CBACB8","#B18099","#946B7B","#5C3445"]]}]';

final colorThemes = [
  for (final item in jsonDecode(colorThemesJson) as List)
    ColorTheme(
      id: item['id'] as String,
      main: [for (final color in item['main'] as List) '$color'],
      shades: [
        for (final column in item['shades'] as List)
          [for (final color in column as List) '$color']
      ],
    )
];

class ColorEngine {
  Object colorThemesJsonValue() => jsonDecode(colorThemesJson);
  Object standardColorsJsonValue() => standardColors;

  RgbColor parseColor(String input) {
    if (input.length > 128)
      throw const FormatException('Color value exceeds limit.');
    final value = input.trim().replaceAll('，', ',');
    if (value.toLowerCase().startsWith('hsl(')) {
      final match = RegExp(
              r'^hsl\(\s*([0-9]+(?:\.[0-9]+)?)\s*,\s*([0-9]+(?:\.[0-9]+)?)%\s*,\s*([0-9]+(?:\.[0-9]+)?)%\s*\)$',
              caseSensitive: false)
          .firstMatch(value);
      if (match == null) throw const FormatException('Use hsl(h, s%, l%).');
      final h = double.parse(match.group(1)!),
          s = double.parse(match.group(2)!),
          l = double.parse(match.group(3)!);
      if (h < 0 || h > 360 || s < 0 || s > 100 || l < 0 || l > 100)
        throw const FormatException('HSL out of range.');
      return fromHsl(h, s / 100, l / 100);
    }
    if (value.contains(',')) {
      // No silently dropped alpha or extra channels.
      final wrapped =
          RegExp(r'^rgb\((.*)\)$', caseSensitive: false).firstMatch(value);
      final parts = (wrapped?.group(1) ?? value)
          .split(',')
          .map((v) => int.tryParse(v.trim()))
          .toList();
      if (parts.length != 3 || parts.any((v) => v == null || v < 0 || v > 255))
        throw const FormatException('RGB uses exactly three integers 0–255.');
      return RgbColor(r: parts[0]!, g: parts[1]!, b: parts[2]!);
    }
    final hex = value.replaceFirst('#', '');
    if (!RegExp(r'^(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$').hasMatch(hex)) {
      throw const FormatException('Color must be #RGB, #RRGGBB or R,G,B');
    }
    final expanded = hex.length == 3
        ? hex.split('').map((char) => '$char$char').join()
        : hex;
    return RgbColor(
      r: int.parse(expanded.substring(0, 2), radix: 16),
      g: int.parse(expanded.substring(2, 4), radix: 16),
      b: int.parse(expanded.substring(4, 6), radix: 16),
    );
  }

  String formatColor(RgbColor color, String format) {
    if (format == 'RGB') return '${color.r}, ${color.g}, ${color.b}';
    final hex = '#${[
      _clamp(color.r),
      _clamp(color.g),
      _clamp(color.b)
    ].map((channel) => channel.toRadixString(16).padLeft(2, '0')).join()}';
    return format == 'HEX_UPPER' ? hex.toUpperCase() : hex.toLowerCase();
  }

  RgbColor applyColorOperation(
      String operation, RgbColor primary, RgbColor secondary) {
    switch (operation) {
      case 'invert':
        return RgbColor(
            r: 255 - primary.r, g: 255 - primary.g, b: 255 - primary.b);
      case 'intersect':
        return RgbColor(
            r: (primary.r * secondary.r / 255).floor(),
            g: (primary.g * secondary.g / 255).floor(),
            b: (primary.b * secondary.b / 255).floor());
      case 'add':
        return RgbColor(
            r: _clamp(primary.r + secondary.r),
            g: _clamp(primary.g + secondary.g),
            b: _clamp(primary.b + secondary.b));
      case 'difference':
        return RgbColor(
            r: (primary.r - secondary.r).abs(),
            g: (primary.g - secondary.g).abs(),
            b: (primary.b - secondary.b).abs());
      case 'average':
        return RgbColor(
            r: ((primary.r + secondary.r) / 2).floor(),
            g: ((primary.g + secondary.g) / 2).floor(),
            b: ((primary.b + secondary.b) / 2).floor());
      default:
        throw FormatException('Unknown color operation $operation');
    }
  }

  double luminance(RgbColor color) {
    double channel(int value) {
      final v = value / 255;
      return v <= 0.04045
          ? v / 12.92
          : math.pow((v + 0.055) / 1.055, 2.4).toDouble();
    }

    return 0.2126 * channel(color.r) +
        0.7152 * channel(color.g) +
        0.0722 * channel(color.b);
  }

  double contrast(RgbColor foreground, RgbColor background) {
    final a = luminance(foreground), b = luminance(background);
    return (math.max(a, b) + .05) / (math.min(a, b) + .05);
  }

  String bestTextColor(RgbColor color) {
    const black = RgbColor(r: 0, g: 0, b: 0),
        white = RgbColor(r: 255, g: 255, b: 255);
    return contrast(black, color) >= contrast(white, color)
        ? '#000000'
        : '#FFFFFF';
  }

  ({double h, double s, double l}) hsl(RgbColor c) {
    final r = c.r / 255,
        g = c.g / 255,
        b = c.b / 255,
        hi = math.max(r, math.max(g, b)),
        lo = math.min(r, math.min(g, b));
    final delta = hi - lo, l = (hi + lo) / 2;
    if (delta == 0) return (h: 0, s: 0, l: l);
    final h = hi == r
        ? ((g - b) / delta) % 6
        : hi == g
            ? (b - r) / delta + 2
            : (r - g) / delta + 4;
    return (h: (h * 60) % 360, s: delta / (1 - (2 * l - 1).abs()), l: l);
  }

  RgbColor fromHsl(double h, double s, double l) {
    if (!h.isFinite ||
        !s.isFinite ||
        !l.isFinite ||
        s < 0 ||
        s > 1 ||
        l < 0 ||
        l > 1) throw const FormatException('HSL out of range.');
    final hue = (h % 360) / 60,
        chroma = (1 - (2 * l - 1).abs()) * s,
        x = chroma * (1 - (hue % 2 - 1).abs()),
        m = l - chroma / 2;
    final (r, g, b) = switch (hue) {
      < 1 => (chroma, x, 0.0),
      < 2 => (x, chroma, 0.0),
      < 3 => (0.0, chroma, x),
      < 4 => (0.0, x, chroma),
      < 5 => (x, 0.0, chroma),
      _ => (chroma, 0.0, x)
    };
    int channel(double v) => ((v + m) * 255).round().clamp(0, 255);
    return RgbColor(r: channel(r), g: channel(g), b: channel(b));
  }

  String hslString(RgbColor color) {
    final v = hsl(color);
    return 'hsl(${v.h.toStringAsFixed(1)}, ${(v.s * 100).toStringAsFixed(1)}%, ${(v.l * 100).toStringAsFixed(1)}%)';
  }

  List<RgbColor> tones(RgbColor color) {
    final v = hsl(color);
    return [
      for (final lightness in [.12, .24, .38, .52, .68, .82, .94])
        fromHsl(v.h, v.s, lightness)
    ];
  }

  int _clamp(int value) => value.clamp(0, 255).round();
}
