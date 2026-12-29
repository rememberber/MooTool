import 'dart:convert';
import 'dart:math';
import 'dart:typed_data';
import 'package:pointycastle/export.dart';

/// Local interoperability utility. Strict, unencrypted PKCS#1 PEM only.
/// RSA-PSS uses SHA-256, MGF1(SHA-256), fixed 32-byte salt. No external
/// commands, network or files. The caller owns the private-session lifecycle.
class RsaToolEngine {
  static const _limit = 8192;
  SecureRandom _random() {
    final random = Random.secure();
    return FortunaRandom()
      ..seed(KeyParameter(
          Uint8List.fromList(List.generate(32, (_) => random.nextInt(256)))));
  }

  String generate(int bits) {
    if (![2048, 3072].contains(bits))
      throw const FormatException('Supported RSA sizes: 2048 and 3072 bits.');
    final generator = RSAKeyGenerator()
      ..init(ParametersWithRandom(
          RSAKeyGeneratorParameters(BigInt.from(65537), bits, 64), _random()));
    final pair = generator.generateKeyPair(),
        private = pair.privateKey as RSAPrivateKey,
        public = pair.publicKey as RSAPublicKey;
    final n = private.modulus!,
        d = private.privateExponent!,
        e = public.publicExponent!,
        p = private.p!,
        q = private.q!;
    return jsonEncode({
      'publicPem': _pem('RSA PUBLIC KEY', [n, e]),
      'privatePem': _pem('RSA PRIVATE KEY', [
        BigInt.zero,
        n,
        e,
        d,
        p,
        q,
        d % (p - BigInt.one),
        d % (q - BigInt.one),
        q.modInverse(p)
      ])
    });
  }

  String sign(String text, String pem) {
    final data = utf8.encode(text);
    if (data.length > 1024 * 1024)
      throw const FormatException('Message exceeds 1 MiB.');
    final key = _private(pem);
    final signer = PSSSigner(RSAEngine(), SHA256Digest(), SHA256Digest())
      ..init(
          true,
          ParametersWithSaltConfiguration(
              PrivateKeyParameter<RSAPrivateKey>(key), _random(), 32));
    final signature = signer.generateSignature(Uint8List.fromList(data));
    return base64.encode(signature.bytes);
  }

  bool verify(String text, String pem, String signature) {
    final data = utf8.encode(text);
    if (data.length > 1024 * 1024 || signature.length > 2048)
      throw const FormatException('Message/signature exceeds limit.');
    final key = _public(pem),
        bytes = base64.decode(signature.replaceAll(RegExp(r'\s+'), ''));
    if (bytes.length != (key.modulus!.bitLength + 7) ~/ 8) return false;
    final signer = PSSSigner(RSAEngine(), SHA256Digest(), SHA256Digest())
      ..init(
          false,
          ParametersWithSaltConfiguration(
              PublicKeyParameter<RSAPublicKey>(key), _random(), 32));
    try {
      return signer.verifySignature(
          Uint8List.fromList(data), PSSSignature(bytes));
    } catch (_) {
      return false;
    }
  }

  void _validatePublic(BigInt n, BigInt e) {
    if (![2048, 3072, 4096].contains(n.bitLength) ||
        n.isEven ||
        e != BigInt.from(65537))
      throw const FormatException(
          'Expected RSA 2048/3072/4096 and exponent 65537.');
  }

  RSAPublicKey _public(String pem) {
    final v = _parse(pem, 'RSA PUBLIC KEY', 2);
    _validatePublic(v[0], v[1]);
    return RSAPublicKey(v[0], v[1]);
  }

  RSAPrivateKey _private(String pem) {
    final v = _parse(pem, 'RSA PRIVATE KEY', 9);
    final n = v[1], e = v[2], d = v[3], p = v[4], q = v[5];
    _validatePublic(n, e);
    if (v[0] != BigInt.zero ||
        p <= BigInt.two ||
        q <= BigInt.two ||
        p.isEven ||
        q.isEven ||
        p == q ||
        p * q != n ||
        d <= BigInt.one ||
        d >= n) throw const FormatException('Invalid two-prime RSA key.');
    final p1 = p - BigInt.one,
        q1 = q - BigInt.one,
        phi = p1 * q1,
        lcm = phi ~/ p1.gcd(q1);
    if ((e * d) % lcm != BigInt.one ||
        v[6] != d % p1 ||
        v[7] != d % q1 ||
        (v[8] * q) % p != BigInt.one)
      throw const FormatException('RSA key arithmetic does not match.');
    // PointyCastle derives the public exponent modulo phi. Canonicalize
    // keys encoded by libraries that use the equivalent Carmichael lambda.
    return RSAPrivateKey(n, e.modInverse(phi), p, q);
  }

  // Tiny strict DER reader for this one flat PKCS#1 structure. Rejects
  // malformed lengths, negative, padded, oversized or extra elements.
  List<BigInt> _parse(String pem, String label, int count) {
    if (pem.length > _limit) throw const FormatException('PEM exceeds limit.');
    final trimmed = pem.trim(),
        head = '-----BEGIN $label-----',
        tail = '-----END $label-----';
    if (!trimmed.startsWith(head) || !trimmed.endsWith(tail))
      throw FormatException('Expected $label in unencrypted PKCS#1 PEM.');
    final body = trimmed
        .substring(head.length, trimmed.length - tail.length)
        .replaceAll(RegExp(r'\s+'), '');
    final bytes = base64.decode(body);
    var pos = 0;
    int length() {
      if (pos >= bytes.length)
        throw const FormatException('Truncated DER length.');
      final first = bytes[pos++];
      if (first < 128) return first;
      final size = first & 127;
      if (size < 1 || size > 2 || pos + size > bytes.length || bytes[pos] == 0)
        throw const FormatException('Invalid DER length.');
      var result = 0;
      for (var i = 0; i < size; i++) result = (result << 8) | bytes[pos++];
      if (result < 128) throw const FormatException('Noncanonical DER.');
      return result;
    }

    if (bytes.isEmpty || bytes[pos++] != 0x30)
      throw const FormatException('Expected DER sequence.');
    final remaining = length();
    if (pos + remaining != bytes.length)
      throw const FormatException('Trailing/truncated DER.');
    final values = <BigInt>[];
    for (var index = 0; index < count; index++) {
      if (pos >= bytes.length || bytes[pos++] != 2)
        throw const FormatException('Expected integer.');
      final n = length();
      if (n < 1 ||
          n > 513 ||
          pos + n > bytes.length ||
          bytes[pos] & 128 != 0 ||
          (n > 1 && bytes[pos] == 0 && bytes[pos + 1] & 128 == 0))
        throw const FormatException('Invalid DER integer.');
      var value = BigInt.zero;
      for (var k = 0; k < n; k++)
        value = (value << 8) | BigInt.from(bytes[pos++]);
      values.add(value);
    }
    if (pos != bytes.length)
      throw const FormatException('Unexpected extra DER fields.');
    return values;
  }

  List<int> _len(int n) => n < 128
      ? [n]
      : n < 256
          ? [0x81, n]
          : [0x82, n >> 8, n & 255];
  List<int> _integer(BigInt a) {
    final bytes = <int>[];
    do {
      bytes.insert(0, (a & BigInt.from(255)).toInt());
      a >>= 8;
    } while (a > BigInt.zero);
    if (bytes.first & 128 != 0) bytes.insert(0, 0);
    return [2, ..._len(bytes.length), ...bytes];
  }

  String _pem(String label, List<BigInt> values) {
    final body = values.expand(_integer).toList();
    final encoded = base64.encode([0x30, ..._len(body.length), ...body]);
    final lines = [
      for (var i = 0; i < encoded.length; i += 64)
        encoded.substring(i, min(i + 64, encoded.length))
    ];
    return ['-----BEGIN $label-----', ...lines, '-----END $label-----']
        .join('\n');
  }
}
