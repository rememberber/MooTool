use base64::{Engine as _, engine::general_purpose::STANDARD};
use chrono::{DateTime, Datelike, TimeDelta, Timelike, Utc};
use hmac::{Hmac, Mac};
use ring::aead::{self, Aad, LessSafeKey, Nonce, UnboundKey};
use serde_json::Value;
use sha2::Sha256;
use std::{
    collections::{BTreeMap, BTreeSet},
    net::{IpAddr, Ipv4Addr, Ipv6Addr},
};
const LIMIT: usize = 128 * 1024;
fn bounded(text: &str) -> Result<(), String> {
    if text.len() > LIMIT {
        Err("Input exceeds 128 KiB".into())
    } else {
        Ok(())
    }
}

pub fn cidr(text: &str) -> Result<String, String> {
    bounded(text)?;
    let (addr, prefix) = text
        .trim()
        .split_once('/')
        .ok_or("Use IP/prefix notation")?;
    let address: IpAddr = addr.parse().map_err(|_| "Invalid IP address")?;
    let p: u32 = prefix.parse().map_err(|_| "Invalid prefix")?;
    match address {
        IpAddr::V4(v) => {
            if p > 32 {
                return Err("IPv4 prefix must be 0–32".into());
            }
            let mask = if p == 0 { 0 } else { u32::MAX << (32 - p) };
            let first = u32::from(v) & mask;
            let last = first | !mask;
            Ok(format!(
                "Network: {}/{}\nNetmask: {}\nFirst: {}\nLast: {}\nAddresses: {}\n",
                Ipv4Addr::from(first),
                p,
                Ipv4Addr::from(mask),
                Ipv4Addr::from(first),
                Ipv4Addr::from(last),
                1u64 << (32 - p)
            ))
        }
        IpAddr::V6(v) => {
            if p > 128 {
                return Err("IPv6 prefix must be 0–128".into());
            }
            let mask = if p == 0 { 0 } else { u128::MAX << (128 - p) };
            let first = u128::from(v) & mask;
            let last = first | !mask;
            let count = if p == 0 {
                "340282366920938463463374607431768211456".into()
            } else {
                (1u128 << (128 - p)).to_string()
            };
            Ok(format!(
                "Network: {}/{}\nFirst: {}\nLast: {}\nAddresses: {}\n",
                Ipv6Addr::from(first),
                p,
                Ipv6Addr::from(first),
                Ipv6Addr::from(last),
                count
            ))
        }
    }
}
pub fn host_preview(text: &str) -> Result<String, String> {
    bounded(text)?;
    let mut entries: BTreeMap<String, BTreeSet<IpAddr>> = BTreeMap::new();
    let mut count = 0;
    for (i, line) in text.lines().enumerate() {
        if i >= 4096 {
            return Err("At most 4096 lines".into());
        }
        let raw = line.split('#').next().unwrap_or("").trim();
        if raw.is_empty() {
            continue;
        }
        let mut parts = raw.split_whitespace();
        let ip: IpAddr = parts
            .next()
            .ok_or("Missing address")?
            .parse()
            .map_err(|_| format!("Line {}: invalid IP", i + 1))?;
        let mut hosts = 0;
        for host in parts {
            if !valid_hostname(host) {
                return Err(format!("Line {}: invalid hostname", i + 1));
            }
            entries
                .entry(host.to_ascii_lowercase())
                .or_default()
                .insert(ip);
            count += 1;
            hosts += 1;
            if count > 4096 {
                return Err("At most 4096 host mappings".into());
            }
        }
        if hosts == 0 {
            return Err(format!("Line {}: missing hostname", i + 1));
        }
    }
    let conflicts: Vec<_> = entries
        .iter()
        .filter(|(_, ips)| ips.len() > 1)
        .map(|(name, ips)| {
            format!(
                "{name}: {}",
                ips.iter()
                    .map(ToString::to_string)
                    .collect::<Vec<_>>()
                    .join(", ")
            )
        })
        .collect();
    let mut out = format!(
        "Mappings: {count}\nUnique hostnames: {}\nMultiple-address names: {}\n\n",
        entries.len(),
        conflicts.len()
    );
    if !conflicts.is_empty() {
        out.push_str("Review (may be intentional, e.g. IPv4 + IPv6):\n");
        out.push_str(&conflicts.join("\n"));
        out.push_str("\n\n");
    }
    for (name, ips) in entries {
        for ip in ips {
            out.push_str(&format!("{ip}\t{name}\n"));
            if out.len() > LIMIT * 2 {
                return Err("Preview exceeds limit".into());
            }
        }
    }
    Ok(out)
}
fn valid_hostname(name: &str) -> bool {
    let n = name.strip_suffix('.').unwrap_or(name);
    !n.is_empty()
        && n.len() <= 253
        && n.split('.').all(|label| {
            !label.is_empty()
                && label.len() <= 63
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        })
}

pub fn ua_summary(text: &str) -> Result<String, String> {
    if text.is_empty() || text.len() > 4096 {
        return Err("User-Agent must contain 1–4096 bytes".into());
    }
    let browser = [
        ("Edg/", "Edge"),
        ("EdgiOS/", "Edge iOS"),
        ("OPR/", "Opera"),
        ("Chrome/", "Chrome"),
        ("CriOS/", "Chrome iOS"),
        ("Firefox/", "Firefox"),
        ("FxiOS/", "Firefox iOS"),
        ("Version/", "Safari (heuristic)"),
    ]
    .iter()
    .find_map(|(tag, name)| {
        text.split_once(tag).map(|(_, rest)| {
            format!(
                "{name} {}",
                rest.chars()
                    .take_while(|c| c.is_ascii_digit() || *c == '.')
                    .collect::<String>()
            )
        })
    })
    .unwrap_or_else(|| "Unknown".into());
    let platform = if text.contains("Android") {
        "Android"
    } else if text.contains("iPhone") || text.contains("iPad") {
        "iOS/iPadOS"
    } else if text.contains("Windows") {
        "Windows"
    } else if text.contains("Macintosh") {
        "macOS"
    } else if text.contains("Linux") {
        "Linux"
    } else {
        "Unknown"
    };
    Ok(format!(
        "Browser: {browser}\nPlatform: {platform}\nMobile token: {}\nHeuristic only; User-Agent strings are not proof of identity.",
        text.contains("Mobile")
    ))
}

fn safe_toml_value(v: &toml::Value, depth: usize, nodes: &mut usize) -> Result<(), String> {
    *nodes += 1;
    if depth > 64 || *nodes > 20_000 {
        return Err("TOML exceeds nesting/node limits".into());
    }
    match v {
        toml::Value::Datetime(_) => Err(
            "TOML date/time values require explicit conversion and are not converted implicitly"
                .into(),
        ),
        toml::Value::Float(f) if !f.is_finite() => Err("Non-finite numbers cannot be JSON".into()),
        toml::Value::Array(a) => {
            for x in a {
                safe_toml_value(x, depth + 1, nodes)?
            }
            Ok(())
        }
        toml::Value::Table(t) => {
            for x in t.values() {
                safe_toml_value(x, depth + 1, nodes)?
            }
            Ok(())
        }
        _ => Ok(()),
    }
}
pub fn toml_to_json(text: &str) -> Result<String, String> {
    bounded(text)?;
    let value: toml::Value = toml::from_str(text).map_err(|_| "Invalid TOML")?;
    safe_toml_value(&value, 0, &mut 0)?;
    let out = serde_json::to_string_pretty(&value).map_err(|_| "Cannot convert TOML to JSON")?;
    if out.len() > LIMIT * 4 {
        return Err("Conversion output exceeds limit".into());
    }
    Ok(out)
}
fn safe_json_toml(v: &Value, depth: usize, nodes: &mut usize) -> Result<(), String> {
    *nodes += 1;
    if depth > 64 || *nodes > 20_000 {
        return Err("JSON exceeds nesting/node limits".into());
    }
    match v {
        Value::Null => Err("TOML has no null value; conversion would be lossy".into()),
        Value::Number(n) if n.is_u64() && n.as_u64().is_some_and(|x| x > i64::MAX as u64) => {
            Err("TOML integer is outside signed 64-bit range".into())
        }
        Value::Array(a) => {
            for x in a {
                safe_json_toml(x, depth + 1, nodes)?
            }
            Ok(())
        }
        Value::Object(o) => {
            for x in o.values() {
                safe_json_toml(x, depth + 1, nodes)?
            }
            Ok(())
        }
        _ => Ok(()),
    }
}
pub fn json_to_toml(text: &str) -> Result<String, String> {
    bounded(text)?;
    let v: Value = serde_json::from_str(text).map_err(|_| "Invalid JSON")?;
    if !v.is_object() {
        return Err("TOML requires a top-level object".into());
    }
    safe_json_toml(&v, 0, &mut 0)?;
    let out = toml::to_string_pretty(&v).map_err(|_| "Cannot convert JSON to TOML")?;
    if out.len() > LIMIT * 4 {
        return Err("Conversion output exceeds limit".into());
    }
    Ok(out)
}

#[derive(Clone)]
struct CronField {
    allowed: BTreeSet<u32>,
    any: bool,
}
fn cron_field(text: &str, min: u32, max: u32) -> Result<CronField, String> {
    let mut allowed = BTreeSet::new();
    for part in text.split(',') {
        let (range, step) = part.split_once('/').unwrap_or((part, "1"));
        let step: u32 = step.parse().map_err(|_| "Invalid step")?;
        if step == 0 || step > max - min + 1 {
            return Err("Invalid step range".into());
        }
        let (lo, hi) = if range == "*" {
            (min, max)
        } else if let Some((a, b)) = range.split_once('-') {
            (
                a.parse().map_err(|_| "Invalid range")?,
                b.parse().map_err(|_| "Invalid range")?,
            )
        } else {
            let v = range.parse().map_err(|_| "Invalid value")?;
            if part.contains('/') {
                return Err("Step requires wildcard or range".into());
            }
            (v, v)
        };
        if lo < min || hi > max || lo > hi {
            return Err("Cron field range exceeds bounds".into());
        }
        for v in (lo..=hi).step_by(step as usize) {
            allowed.insert(v);
        }
    }
    Ok(CronField {
        allowed,
        any: text == "*",
    })
}
pub fn cron_next(expression: &str, now: DateTime<Utc>, count: usize) -> Result<String, String> {
    if expression.len() > 256 || !(1..=10).contains(&count) {
        return Err("5-field cron, at most 10 results".into());
    }
    let fields: Vec<_> = expression.split_whitespace().collect();
    if fields.len() != 5 {
        return Err("Expected minute hour day month weekday; UTC only".into());
    }
    let mi = cron_field(fields[0], 0, 59)?;
    let h = cron_field(fields[1], 0, 23)?;
    let dom = cron_field(fields[2], 1, 31)?;
    let mon = cron_field(fields[3], 1, 12)?;
    let dow = cron_field(fields[4], 0, 6)?;
    let mut curr = now
        .with_second(0)
        .and_then(|d| d.with_nanosecond(0))
        .ok_or("Invalid time")?;
    let mut result = Vec::new();
    // A full Gregorian leap cycle window is bounded; skip unmatched days,
    // then advance minutes only within eligible days.
    let limit = curr
        .checked_add_signed(TimeDelta::days(366 * 4 + 2))
        .ok_or("Date range overflow")?;
    curr = curr
        .checked_add_signed(TimeDelta::minutes(1))
        .ok_or("Date range overflow")?;
    while curr <= limit && result.len() < count {
        let day_match = dom.allowed.contains(&curr.day());
        let week_match = dow.allowed.contains(&curr.weekday().num_days_from_sunday());
        let both = if !dom.any && !dow.any {
            day_match || week_match
        } else {
            day_match && week_match
        };
        if !mon.allowed.contains(&curr.month()) || !both {
            curr = curr
                .date_naive()
                .succ_opt()
                .and_then(|d| d.and_hms_opt(0, 0, 0))
                .map(|d| d.and_utc())
                .ok_or("Date range overflow")?;
            continue;
        }
        if h.allowed.contains(&curr.hour()) && mi.allowed.contains(&curr.minute()) {
            result.push(curr.to_rfc3339());
        }
        curr = curr
            .checked_add_signed(TimeDelta::minutes(1))
            .ok_or("Date range overflow")?;
    }
    if result.is_empty() {
        return Err("No occurrences in the bounded four-year window".into());
    }
    Ok(format!(
        "UTC · {} occurrence(s)\n{}",
        result.len(),
        result.join("\n")
    ))
}

pub fn random_hex(bytes: usize) -> Result<String, String> {
    if !(1..=4096).contains(&bytes) {
        return Err("Random bytes must be 1–4096".into());
    }
    let mut b = vec![0u8; bytes];
    getrandom::fill(&mut b).map_err(|_| "OS secure random unavailable")?;
    Ok(hex::encode(b))
}
pub fn random_password(length: usize) -> Result<String, String> {
    if !(8..=256).contains(&length) {
        return Err("Password length must be 8–256".into());
    }
    const ALPHABET: &[u8] =
        b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%^&*_-+=";
    let cutoff = 256 - 256 % ALPHABET.len();
    let mut result = String::with_capacity(length);
    let mut batch = [0u8; 64];
    while result.len() < length {
        getrandom::fill(&mut batch).map_err(|_| "OS secure random unavailable")?;
        for b in batch {
            if (b as usize) < cutoff {
                result.push(ALPHABET[b as usize % ALPHABET.len()] as char);
                if result.len() == length {
                    break;
                }
            }
        }
    }
    Ok(result)
}
pub fn hmac_sha256(key: &str, text: &str) -> Result<String, String> {
    bounded(key)?;
    bounded(text)?;
    if key.is_empty() {
        return Err("Key is required".into());
    }
    let mut mac = Hmac::<Sha256>::new_from_slice(key.as_bytes()).map_err(|_| "Invalid HMAC key")?;
    mac.update(text.as_bytes());
    Ok(hex::encode(mac.finalize().into_bytes()))
}
fn aead_key(hexkey: &str) -> Result<LessSafeKey, String> {
    if hexkey.len() != 64 {
        return Err("AES-256-GCM needs a 64-character hex (32-byte) random key".into());
    }
    let key = zeroize::Zeroizing::new(hex::decode(hexkey).map_err(|_| "Invalid hex key")?);
    Ok(LessSafeKey::new(
        UnboundKey::new(&aead::AES_256_GCM, &key).map_err(|_| "Invalid AES key")?,
    ))
}
pub fn aes_encrypt(hexkey: &str, text: &str) -> Result<String, String> {
    bounded(text)?;
    let key = aead_key(hexkey)?;
    let mut nonce = [0u8; 12];
    getrandom::fill(&mut nonce).map_err(|_| "OS secure random unavailable")?;
    let mut bytes = text.as_bytes().to_vec();
    key.seal_in_place_append_tag(
        Nonce::assume_unique_for_key(nonce),
        Aad::from(b"MooToolCPUI-AES-GCM-v1"),
        &mut bytes,
    )
    .map_err(|_| "Encryption failed")?;
    Ok(format!(
        "mct1.{}.{}",
        hex::encode(nonce),
        STANDARD.encode(bytes)
    ))
}
pub fn aes_decrypt(hexkey: &str, text: &str) -> Result<String, String> {
    if text.len() > LIMIT * 2 {
        return Err("Encrypted input exceeds limit".into());
    }
    let key = aead_key(hexkey)?;
    let mut parts = text.trim().split('.');
    if parts.next() != Some("mct1") {
        return Err("Expected MooTool AES-GCM v1 envelope".into());
    }
    let nonce: [u8; 12] = hex::decode(parts.next().ok_or("Missing nonce")?)
        .map_err(|_| "Invalid nonce")?
        .try_into()
        .map_err(|_| "Invalid nonce length")?;
    let mut bytes = STANDARD
        .decode(parts.next().ok_or("Missing encrypted data")?)
        .map_err(|_| "Invalid ciphertext encoding")?;
    if parts.next().is_some() || bytes.len() > LIMIT + 16 {
        return Err("Invalid encrypted envelope".into());
    }
    let plain = key
        .open_in_place(
            Nonce::assume_unique_for_key(nonce),
            Aad::from(b"MooToolCPUI-AES-GCM-v1"),
            &mut bytes,
        )
        .map_err(|_| "Authentication failed; wrong key or modified data")?;
    String::from_utf8(plain.to_vec()).map_err(|_| "Decrypted data is not UTF-8".into())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cidr_and_hosts() {
        assert!(cidr("192.168.1.18/24").unwrap().contains("192.168.1.0/24"));
        assert!(
            cidr("::/0")
                .unwrap()
                .contains("340282366920938463463374607431768211456")
        );
        assert!(cidr("1.2.3.4/33").is_err());
        assert!(
            host_preview("127.0.0.1 localhost\n::1 localhost # comment")
                .unwrap()
                .contains("Multiple-address names: 1")
        );
        assert!(host_preview("not-an-ip bad").is_err());
    }
    #[test]
    fn cron_utc_and_rejection() {
        let date = DateTime::parse_from_rfc3339("2026-01-01T08:01:00Z")
            .unwrap()
            .with_timezone(&Utc);
        assert!(
            cron_next("*/15 * * * *", date, 2)
                .unwrap()
                .contains("08:15:00")
        );
        assert!(cron_next("0 0 31 2 *", date, 1).is_err());
        assert!(cron_next("*/0 * * * *", date, 1).is_err());
    }
    #[test]
    fn config_conversion_and_ua() {
        let t = json_to_toml(r#"{"foo":true,"list":[1,2]}"#).unwrap();
        let back: Value = serde_json::from_str(&toml_to_json(&t).unwrap()).unwrap();
        assert_eq!(back["foo"], true);
        assert!(json_to_toml("{\"x\":null}").is_err());
        assert!(toml_to_json("when=1979-05-27T07:32:00Z").is_err());
        assert!(
            ua_summary("Mozilla Macintosh Chrome/123.0.0.0 Edg/124.1")
                .unwrap()
                .contains("Edge 124.1")
        );
    }
    #[test]
    fn qr_model_and_fixture() {
        use std::io::Write;
        let cases = [
            ("ascii", "https://example.invalid/cpui".to_owned()),
            ("unicode", "MooTool 本地二维码・日本語".to_owned()),
            ("dense", "A".repeat(512)),
        ];
        for (name, payload) in cases {
            let (side, bitmap, svg) = qr(&payload).unwrap();
            assert_eq!(bitmap.len(), side as usize * side as usize * 4);
            assert!(side >= 29 * 6 && side % 6 == 0);
            assert!(
                bitmap
                    .as_chunks::<4>()
                    .0
                    .iter()
                    .all(|p| *p == [255, 255, 255, 255] || *p == [0, 0, 0, 255])
            );
            // Quiet zone, including corners: four modules on every edge.
            for y in 0..side as usize {
                for x in 0..side as usize {
                    if x < 24 || y < 24 || x >= side as usize - 24 || y >= side as usize - 24 {
                        let at = (y * side as usize + x) * 4;
                        assert_eq!(&bitmap[at..at + 4], &[255, 255, 255, 255]);
                    }
                }
            }
            assert!(!svg.contains(&payload));
            assert!(!svg.contains("<script"));
            // Opt-in, test-only exchange with the macOS independent Vision decoder.
            // No overwrite; the script supplies a freshly created private directory.
            if let Some(dir) = std::env::var_os("MOOTOOL_CPUI_QR_FIXTURE_DIR") {
                let dir = std::path::PathBuf::from(dir);
                for (suffix, bytes) in [
                    ("rgba", bitmap),
                    ("size", side.to_string().into_bytes()),
                    ("expected", payload.into_bytes()),
                    ("svg", svg.into_bytes()),
                ] {
                    let mut file = std::fs::OpenOptions::new()
                        .write(true)
                        .create_new(true)
                        .open(dir.join(format!("{name}.{suffix}")))
                        .unwrap();
                    file.write_all(&bytes).unwrap();
                }
            }
        }
        assert!(qr("").is_err());
        assert!(qr(&"x".repeat(513)).is_err());
    }
    #[test]
    fn crypto_vectors_and_tamper() {
        assert_eq!(
            hmac_sha256("key", "The quick brown fox jumps over the lazy dog").unwrap(),
            "f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8"
        );
        let key = random_hex(32).unwrap();
        assert_eq!(key.len(), 64);
        let encrypted = aes_encrypt(&key, "本地合成").unwrap();
        assert_eq!(aes_decrypt(&key, &encrypted).unwrap(), "本地合成");
        let mut parts = encrypted.split('.').collect::<Vec<_>>();
        let mut bad = STANDARD.decode(parts[2]).unwrap();
        bad[0] ^= 1;
        let encoded = STANDARD.encode(bad);
        parts[2] = &encoded;
        assert!(aes_decrypt(&key, &parts.join(".")).is_err());
        assert_ne!(aes_encrypt(&key, "本地合成").unwrap(), encrypted);
        assert_eq!(random_password(64).unwrap().len(), 64);
    }
}

/// QR model and quiet zone are generated locally; the text is never placed in
/// SVG markup, only the encoded monochrome modules.
pub fn qr(text: &str) -> Result<(u32, Vec<u8>, String), String> {
    if text.is_empty() || text.len() > 512 {
        return Err("QR payload must contain 1–512 UTF-8 bytes".into());
    }
    let code = qrcode::QrCode::with_error_correction_level(text.as_bytes(), qrcode::EcLevel::M)
        .map_err(|_| "Cannot encode QR payload")?;
    let width = code.width();
    let colors = code.to_colors();
    let side = width + 8;
    let scale = 6;
    let pixels = side * scale;
    let mut data = vec![255u8; pixels * pixels * 4];
    let mut svg = format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 {side} {side}\" shape-rendering=\"crispEdges\"><rect width=\"100%\" height=\"100%\" fill=\"white\"/><path fill=\"black\" d=\""
    );
    for y in 0..width {
        for x in 0..width {
            if colors[y * width + x] != qrcode::Color::Dark {
                continue;
            }
            svg.push_str(&format!("M{} {}h1v1h-1z", x + 4, y + 4));
            for py in (y + 4) * scale..(y + 5) * scale {
                for px in (x + 4) * scale..(x + 5) * scale {
                    let i = (py * pixels + px) * 4;
                    data[i..i + 3].fill(0);
                }
            }
        }
    }
    svg.push_str("\"/></svg>");
    Ok((pixels as u32, data, svg))
}
pub fn dns_lookup(name: &str, cancel: crate::services::task::Cancel) -> Result<String, String> {
    if !valid_hostname(name) && name.parse::<IpAddr>().is_err() {
        return Err("Enter one hostname or IP address, no URL/port".into());
    }
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|_| "Cannot start resolver")?;
    let result=runtime.block_on(async {
        tokio::select!{
            out=tokio::time::timeout(std::time::Duration::from_secs(5),tokio::net::lookup_host((name,0)))=>{
                let addresses=out.map_err(|_|"DNS lookup timed out")?.map_err(|_|"DNS lookup failed")?;
                let ips:BTreeSet<_>=addresses.take(64).map(|x|x.ip()).collect();
                Ok(ips.iter().map(ToString::to_string).collect::<Vec<_>>().join("\n"))
            },
            _=async {loop{if cancel.check().is_err(){break}tokio::time::sleep(std::time::Duration::from_millis(30)).await}}=>Err("Cancelled"),
        }
    });
    runtime.shutdown_timeout(std::time::Duration::from_millis(100));
    result.map_err(str::to_owned)
}
#[cfg(test)]
mod qr_tests {
    use super::*;
    #[test]
    fn qr_quiet_zone_and_payload_bounds() {
        let (side, data, svg) = qr("MooTool local fixture").unwrap();
        assert!(side > 100);
        assert_eq!(data.len(), side as usize * side as usize * 4);
        assert!(data[..24 * side as usize * 4].iter().all(|b| *b == 255));
        assert!(data.contains(&0));
        assert!(!svg.contains("MooTool"));
        assert!(qr("").is_err());
        assert!(qr(&"x".repeat(513)).is_err());
    }
    #[test]
    fn dns_numeric_fixture() {
        let result = dns_lookup("127.0.0.1", crate::services::task::Cancel::default()).unwrap();
        assert_eq!(result, "127.0.0.1");
        assert!(
            dns_lookup(
                "https://example.invalid",
                crate::services::task::Cancel::default()
            )
            .is_err()
        );
    }
}
