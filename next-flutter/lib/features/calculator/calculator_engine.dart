class CalculatorEngine {
  String evaluateExpression(String expression) {
    final source = expression.trim().replaceFirst(RegExp(r'=$'), '');
    if (source.isEmpty ||
        source.length > 500 ||
        !RegExp(r'^[\d+\-*/().\s]+$').hasMatch(source)) {
      throw const FormatException('Invalid expression');
    }
    return _ArithmeticParser(source).parse().display();
  }

  String convertBase(String value, int from, int to) {
    final normalized = value.trim();
    if (from < 2 ||
        from > 36 ||
        to < 2 ||
        to > 36 ||
        normalized.isEmpty ||
        normalized.length > 4096)
      throw const FormatException('Bases 2–36; at most 4096 digits.');
    if (!RegExp(r'^[+-]?[0-9a-zA-Z]+$').hasMatch(normalized))
      throw const FormatException('Invalid digits.');
    final parsed = BigInt.tryParse(normalized, radix: from);
    if (parsed == null)
      throw const FormatException('Invalid value for the selected base.');
    return parsed.toRadixString(to);
  }

  String gcd(String left, String right) {
    var a = _abs(_parseInteger(left));
    var b = _abs(_parseInteger(right));
    while (b != BigInt.zero) {
      final next = a % b;
      a = b;
      b = next;
    }
    return a.toString();
  }

  String lcm(String left, String right) {
    final a = _parseInteger(left);
    final b = _parseInteger(right);
    if (a == BigInt.zero || b == BigInt.zero) return '0';
    return (_abs(a ~/ BigInt.parse(gcd(left, right)) * b)).toString();
  }

  String permutation(String nValue, String mValue) {
    final pair = _parseCountPair(nValue, mValue);
    var result = BigInt.one;
    for (var value = pair.$1 - pair.$2 + 1; value <= pair.$1; value++) {
      result *= BigInt.from(value);
    }
    return result.toString();
  }

  String combination(String nValue, String mValue) {
    final pair = _parseCountPair(nValue, mValue);
    final n = pair.$1;
    final requested = pair.$2;
    final m = requested < n - requested ? requested : n - requested;
    var result = BigInt.one;
    for (var index = 1; index <= m; index++) {
      result = result * BigInt.from(n - m + index) ~/ BigInt.from(index);
    }
    return result.toString();
  }

  BigInt _parseInteger(String value) {
    if (value.length > 4096 || !RegExp(r'^[+-]?\d+$').hasMatch(value.trim())) {
      throw const FormatException('An integer is required');
    }
    return BigInt.parse(value.trim());
  }

  (int, int) _parseCountPair(String nValue, String mValue) {
    final n = int.parse(nValue);
    final m = int.parse(mValue);
    if (n < 0 || m < 0 || m > n || n > 5000) {
      throw const FormatException('Require 0 <= m <= n <= 5000');
    }
    return (n, m);
  }

  BigInt _abs(BigInt value) => value < BigInt.zero ? -value : value;
}

/// Bounded exact rational arithmetic. Only final nonterminating decimal
/// display is rounded (24 places); integer operations do not use doubles.
class _Rational {
  _Rational(BigInt n, BigInt d) {
    if (d == BigInt.zero) throw const FormatException('Division by zero.');
    if (d.isNegative) {
      n = -n;
      d = -d;
    }
    final g = n.gcd(d);
    numerator = n ~/ g;
    denominator = d ~/ g;
    if (numerator.bitLength > 4096 || denominator.bitLength > 4096)
      throw const FormatException('Arithmetic magnitude exceeds limit.');
  }
  late final BigInt numerator, denominator;
  factory _Rational.parse(String text) {
    if (text.length > 128)
      throw const FormatException('Number exceeds 128 digits.');
    final parts = text.split('.'), fraction = parts.length == 2 ? parts[1] : '';
    return _Rational(
        BigInt.parse(parts.join()), BigInt.from(10).pow(fraction.length));
  }
  _Rational operator +(_Rational b) => _Rational(
      numerator * b.denominator + b.numerator * denominator,
      denominator * b.denominator);
  _Rational operator -(_Rational b) => _Rational(
      numerator * b.denominator - b.numerator * denominator,
      denominator * b.denominator);
  _Rational operator *(_Rational b) =>
      _Rational(numerator * b.numerator, denominator * b.denominator);
  _Rational operator /(_Rational b) =>
      _Rational(numerator * b.denominator, denominator * b.numerator);
  _Rational get negated => _Rational(-numerator, denominator);
  String display() {
    if (denominator == BigInt.one) return numerator.toString();
    final scale = BigInt.from(10).pow(24), absolute = numerator.abs() * scale;
    var rounded = absolute ~/ denominator;
    if ((absolute % denominator) * BigInt.two >= denominator)
      rounded += BigInt.one;
    final integer = rounded ~/ scale;
    final fraction = (rounded % scale)
        .toString()
        .padLeft(24, '0')
        .replaceFirst(RegExp(r'0+$'), '');
    return '${numerator.isNegative && rounded != BigInt.zero ? '-' : ''}$integer${fraction.isEmpty ? '' : '.$fraction'}';
  }
}

class _ArithmeticParser {
  _ArithmeticParser(this.source);
  final String source;
  var position = 0, depth = 0;

  _Rational parse() {
    final result = _parseAddition();
    _skipWhitespace();
    if (position != source.length)
      throw const FormatException('Invalid expression');
    return result;
  }

  _Rational _parseAddition() {
    var result = _parseMultiplication();
    while (true) {
      if (_consume('+')) {
        result += _parseMultiplication();
      } else if (_consume('-')) {
        result -= _parseMultiplication();
      } else {
        return result;
      }
    }
  }

  _Rational _parseMultiplication() {
    var result = _parseUnary();
    while (true) {
      if (_consume('*')) {
        result *= _parseUnary();
      } else if (_consume('/')) {
        result /= _parseUnary();
      } else {
        return result;
      }
    }
  }

  _Rational _parseUnary() {
    if (++depth > 64)
      throw const FormatException('Expression nesting exceeds 64.');
    try {
      if (_consume('+')) return _parseUnary();
      if (_consume('-')) return _parseUnary().negated;
      return _parsePrimary();
    } finally {
      depth--;
    }
  }

  _Rational _parsePrimary() {
    if (_consume('(')) {
      final result = _parseAddition();
      if (!_consume(')')) throw const FormatException('Invalid expression');
      return result;
    }
    _skipWhitespace();
    final match = RegExp(r'^(?:\d+(?:\.\d*)?|\.\d+)')
        .matchAsPrefix(source.substring(position));
    if (match == null) throw const FormatException('Invalid expression');
    position += match.end;
    return _Rational.parse(match.group(0)!);
  }

  bool _consume(String token) {
    _skipWhitespace();
    if (position >= source.length || source[position] != token) return false;
    position += 1;
    return true;
  }

  void _skipWhitespace() {
    while (
        position < source.length && RegExp(r'\s').hasMatch(source[position])) {
      position += 1;
    }
  }
}
