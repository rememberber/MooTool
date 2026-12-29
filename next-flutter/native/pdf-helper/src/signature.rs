//! Bounded Ed25519 verification via audited ring, no signing or key storage.
//! The product's compiled independent public root is supplied by the caller.
use ring::signature::{ED25519, UnparsedPublicKey};
use std::io::{self, Read};
pub const ARG: &str = "--verify-ed25519-v1";
pub const ARG_V2: &str = "--verify-ed25519-v2";
const MAX: usize = 32 * 1024;
fn verify_frame(mut input: impl Read, exact_eof: bool) -> Result<String, String> {
    let mut key = [0u8; 32];
    let mut sig = [0u8; 64];
    let mut len = [0u8; 4];
    input
        .read_exact(&mut key)
        .and_then(|_| input.read_exact(&mut sig))
        .and_then(|_| input.read_exact(&mut len))
        .map_err(|_| "Invalid signature frame")?;
    let size = u32::from_be_bytes(len) as usize;
    if size == 0 || size > MAX || key.iter().all(|b| *b == 0) {
        return Err("Signature input exceeds limits".into());
    }
    let mut raw = vec![0; size];
    input
        .read_exact(&mut raw)
        .map_err(|_| "Incomplete signature payload")?;
    let mut extra = [0; 1];
    if exact_eof
        && input
            .read(&mut extra)
            .map_err(|_| "Invalid signature frame")?
            != 0
    {
        return Err("Unexpected trailing signature bytes".into());
    }
    UnparsedPublicKey::new(&ED25519, key)
        .verify(&raw, &sig)
        .map_err(|_| "Signature verification failed".to_owned())?;
    use sha2::{Digest, Sha256};
    let mut digest = Sha256::new();
    digest.update(key);
    digest.update(sig);
    digest.update(len);
    digest.update(&raw);
    Ok(hex::encode(digest.finalize()))
}
fn verify(input: impl Read) -> Result<(), String> {
    verify_frame(input, true).map(|_| ())
}
/// The one-shot reply proves which exact bounded frame was verified. Unlike
/// v1, no EOF handshake is needed before the child can report its verdict.
pub fn worker_v2_main() -> Result<(), String> {
    use std::io::Write;
    let digest = verify_frame(io::stdin().lock(), false)?;
    let mut out = io::stdout().lock();
    out.write_all(digest.as_bytes())
        .map_err(|_| "Signature reply failed".to_owned())?;
    out.flush().map_err(|_| "Signature reply failed".to_owned())
}
pub fn worker_main() -> Result<(), String> {
    verify(io::stdin().lock())
}
#[cfg(test)]
mod tests {
    use super::*;
    use ring::signature::{Ed25519KeyPair, KeyPair};
    #[test]
    fn real_flutter_synthetic_manifest_vector() {
        use base64::Engine;
        let fixture: serde_json::Value = serde_json::from_str(include_str!(
            "../../../test/fixtures/p4-synthetic-signed-envelope.json"
        ))
        .unwrap();
        let decode_hex = |value: &str| hex::decode(value).unwrap();
        let payload = base64::engine::general_purpose::STANDARD
            .decode(fixture["payload"].as_str().unwrap())
            .unwrap();
        let mut frame = decode_hex(fixture["root"].as_str().unwrap());
        frame.extend_from_slice(&decode_hex(fixture["signature"].as_str().unwrap()));
        frame.extend_from_slice(&(payload.len() as u32).to_be_bytes());
        frame.extend_from_slice(&payload);
        assert!(verify(frame.as_slice()).is_ok());
    }
    #[test]
    fn valid_tampered_wrong_key_and_trailing() {
        let p = Ed25519KeyPair::from_seed_unchecked(&[81; 32]).unwrap();
        let data = b"synthetic manifest";
        let mut frame = vec![];
        frame.extend_from_slice(p.public_key().as_ref());
        frame.extend_from_slice(p.sign(data).as_ref());
        frame.extend_from_slice(&(data.len() as u32).to_be_bytes());
        frame.extend_from_slice(data);
        assert!(verify(frame.as_slice()).is_ok());
        let mut bad = frame.clone();
        *bad.last_mut().unwrap() ^= 1;
        assert!(verify(bad.as_slice()).is_err());
        bad = frame.clone();
        bad[0] ^= 1;
        assert!(verify(bad.as_slice()).is_err());
        frame.push(0);
        assert!(verify(frame.as_slice()).is_err());
    }
}
