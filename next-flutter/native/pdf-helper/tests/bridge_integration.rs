use lopdf::{Document, Object, Stream, dictionary};
use serde_json::{Value, json};
use std::{
    io::{Read, Write},
    path::Path,
    process::{Command, Stdio},
};
fn synthetic(label: &str) -> Vec<u8> {
    let mut d = Document::with_version("1.4");
    let pages = d.new_object_id();
    let font =
        d.add_object(dictionary! {"Type"=>"Font","Subtype"=>"Type1","BaseFont"=>"Helvetica"});
    let mut pixels = vec![0u8; 750 * 500 * 3];
    let mut seed = 12345u32;
    for p in &mut pixels {
        seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
        *p = (seed >> 24) as u8;
    }
    let image=d.add_object(Stream::new(dictionary!{"Type"=>"XObject","Subtype"=>"Image","Width"=>750,"Height"=>500,"ColorSpace"=>"DeviceRGB","BitsPerComponent"=>8},pixels));
    let contents=d.add_object(Stream::new(dictionary!{},format!("BT /F1 24 Tf 30 650 Td ({label}) Tj ET\nq 500 0 0 350 30 30 cm /Photo Do Q\n0 0 100 100 re S").into_bytes()));
    let page=d.add_object(dictionary!{"Type"=>"Page","Parent"=>pages,"MediaBox"=>vec![0.into(),0.into(),612.into(),792.into()],"Resources"=>dictionary!{"Font"=>dictionary!{"F1"=>font},"XObject"=>dictionary!{"Photo"=>image}},"Contents"=>contents});
    d.objects.insert(
        pages,
        Object::Dictionary(dictionary! {"Type"=>"Pages","Count"=>1,"Kids"=>vec![page.into()]}),
    );
    let catalog = d.add_object(dictionary! {"Type"=>"Catalog","Pages"=>pages});
    d.trailer.set("Root", catalog);
    let mut out = vec![];
    d.save_to(&mut out).unwrap();
    out
}
fn bridge(request: Value, body: &[u8], cancel: bool) -> (Value, Vec<u8>) {
    let mut child = Command::new(env!("CARGO_BIN_EXE_mootool-flutter-pdf-helper"))
        .arg("--flutter-pdf-bridge-v1")
        .env("MOOTOOL_FLUTTER_PDF_BRIDGE", "1")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut input = child.stdin.take().unwrap();
    let header = serde_json::to_vec(&request).unwrap();
    input
        .write_all(&(header.len() as u32).to_be_bytes())
        .unwrap();
    input.write_all(&header).unwrap();
    input.write_all(body).unwrap();
    input.flush().unwrap();
    if cancel {
        input.write_all(b"x").unwrap();
        input.flush().unwrap();
    }
    let mut result = vec![];
    child
        .stdout
        .take()
        .unwrap()
        .read_to_end(&mut result)
        .unwrap();
    assert!(child.wait().unwrap().success());
    drop(input);
    let n = u32::from_be_bytes(result[..4].try_into().unwrap()) as usize;
    (
        serde_json::from_slice(&result[4..4 + n]).unwrap(),
        result[4 + n..].to_vec(),
    )
}
fn content(data: &[u8], page: u32) -> String {
    let doc = Document::load_mem(data).unwrap();
    String::from_utf8(doc.get_page_content(doc.get_pages()[&page])).unwrap()
}
fn request(path: &Path) -> Value {
    json!({"op":"compress","path":path,"quality":80,"dpi":180,"target":560000})
}
#[test]
fn actual_bridge_compress_organize_export_and_cancel() {
    let root = tempfile::tempdir().unwrap();
    let file = root.path().join("a.pdf");
    let other = root.path().join("b.pdf");
    let a = synthetic("MooTool A");
    let b = synthetic("MooTool B");
    std::fs::write(&file, &a).unwrap();
    std::fs::write(&other, &b).unwrap();
    let (meta, compressed) = bridge(request(&file), &[], false);
    assert!(meta["error"].is_null(), "{meta}");
    assert!(compressed.len() <= 560000);
    assert_eq!(content(&a, 1), content(&compressed, 1));
    assert_eq!(std::fs::read(&file).unwrap(), a);
    let (meta, organized) = bridge(
        json!({"op":"organize","sources":[{"path":other,"ranges":"1"},{"path":file,"ranges":"1"}]}),
        &[],
        false,
    );
    assert!(meta["error"].is_null(), "{meta}");
    assert_eq!(meta["pages"], 2);
    assert!(content(&organized, 1).contains("MooTool B"));
    assert!(content(&organized, 2).contains("MooTool A"));
    let out = root.path().join("new.pdf");
    let (meta, body) = bridge(
        json!({"op":"export","path":out,"bytes":compressed.len()}),
        &compressed,
        false,
    );
    assert!(meta["error"].is_null());
    assert!(body.is_empty());
    assert_eq!(std::fs::read(&out).unwrap(), compressed);
    let (meta, _) = bridge(
        json!({"op":"export","path":out,"bytes":organized.len()}),
        &organized,
        false,
    );
    assert!(!meta["error"].is_null());
    assert_eq!(std::fs::read(&out).unwrap(), compressed);
    let (meta, _) = bridge(request(&file), &[], true);
    assert!(!meta["error"].is_null(), "{meta}");
    let invalid = root.path().join("invalid.pdf");
    std::fs::write(&invalid, b"not PDF").unwrap();
    let (meta, _) = bridge(request(&invalid), &[], false);
    assert!(!meta["error"].is_null());
    #[cfg(unix)]
    {
        let link = root.path().join("link.pdf");
        std::os::unix::fs::symlink(&file, &link).unwrap();
        let (meta, _) = bridge(request(&link), &[], false);
        assert!(!meta["error"].is_null());
    }
}

#[test]
fn actual_qr_media_read_export_and_rejection() {
    let root = tempfile::tempdir().unwrap();
    for (index, payload) in [
        "MooTool synthetic QR",
        "中文 QR 日本語",
        "https://example.invalid/local",
    ]
    .iter()
    .enumerate()
    {
        let qr = qrcode::QrCode::new(payload.as_bytes()).unwrap();
        let side = (qr.width() + 8) * 8;
        let image = image::GrayImage::from_fn(side as u32, side as u32, |x, y| {
            let x = x as isize / 8 - 4;
            let y = y as isize / 8 - 4;
            let dark = x >= 0
                && y >= 0
                && (x as usize) < qr.width()
                && (y as usize) < qr.width()
                && qr[(x as usize, y as usize)] == qrcode::Color::Dark;
            image::Luma([if dark { 0 } else { 255 }])
        });
        let file = root.path().join(format!("{index}.png"));
        image.save(&file).unwrap();
        let (meta, body) = bridge(json!({"op":"scan_qr","path":file}), &[], false);
        assert!(meta["error"].is_null(), "{meta}");
        assert!(String::from_utf8(body).unwrap().contains(payload));
        let (meta, body) = bridge(json!({"op":"read_media","path":file}), &[], false);
        assert!(meta["error"].is_null());
        assert_eq!(body, std::fs::read(&file).unwrap());
        let out = root.path().join(format!("export-{index}.png"));
        let (meta, _) = bridge(
            json!({"op":"export_media","path":out,"bytes":body.len()}),
            &body,
            false,
        );
        assert!(meta["error"].is_null());
        let (meta, _) = bridge(
            json!({"op":"export_media","path":out,"bytes":1}),
            b"x",
            false,
        );
        assert!(!meta["error"].is_null());
        assert_eq!(std::fs::read(out).unwrap(), body);
    }
    let invalid = root.path().join("invalid.png");
    std::fs::write(&invalid, b"not PNG").unwrap();
    let (meta, _) = bridge(json!({"op":"scan_qr","path":invalid}), &[], false);
    assert!(!meta["error"].is_null());
    #[cfg(unix)]
    {
        let link = root.path().join("link.png");
        std::os::unix::fs::symlink(&invalid, &link).unwrap();
        let (meta, _) = bridge(json!({"op":"read_media","path":link}), &[], false);
        assert!(!meta["error"].is_null());
    }
}

#[test]
fn actual_signature_worker_accepts_long_signed_manifest_frame() {
    use base64::Engine;
    let fixture: serde_json::Value = serde_json::from_str(include_str!(
        "../../../test/fixtures/p4-synthetic-signed-envelope.json"
    ))
    .unwrap();
    let decode = |value: &str| hex::decode(value).unwrap();
    let payload = base64::engine::general_purpose::STANDARD
        .decode(fixture["payload"].as_str().unwrap())
        .unwrap();
    let mut frame = decode(fixture["root"].as_str().unwrap());
    frame.extend_from_slice(&decode(fixture["signature"].as_str().unwrap()));
    frame.extend_from_slice(&(payload.len() as u32).to_be_bytes());
    frame.extend_from_slice(&payload);
    let mut child = Command::new(env!("CARGO_BIN_EXE_mootool-flutter-pdf-helper"))
        .arg("--verify-ed25519-v1")
        .env_clear()
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    let mut input = child.stdin.take().unwrap();
    input.write_all(&frame).unwrap();
    input.flush().unwrap();
    drop(input);
    let result = child.wait_with_output().unwrap();
    assert!(
        result.status.success(),
        "actual signature helper returned {:?}: {}",
        result.status.code(),
        String::from_utf8_lossy(&result.stderr)
    );
}

#[test]
fn signature_v2_reports_exact_frame_without_eof() {
    use ring::signature::{Ed25519KeyPair, KeyPair};
    use sha2::{Digest, Sha256};
    let key = Ed25519KeyPair::from_seed_unchecked(&[93; 32]).unwrap();
    let data = vec![0xa5; 12000];
    let mut frame = key.public_key().as_ref().to_vec();
    frame.extend_from_slice(key.sign(&data).as_ref());
    frame.extend_from_slice(&(data.len() as u32).to_be_bytes());
    frame.extend_from_slice(&data);
    let mut child = Command::new(env!("CARGO_BIN_EXE_mootool-flutter-pdf-helper"))
        .arg("--verify-ed25519-v2")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    let mut input = child.stdin.take().unwrap();
    input.write_all(&frame).unwrap();
    input.flush().unwrap();
    let result = child.wait_with_output().unwrap();
    drop(input);
    assert!(result.status.success());
    assert_eq!(
        result.stdout,
        hex::encode(Sha256::digest(&frame)).as_bytes()
    );
}
