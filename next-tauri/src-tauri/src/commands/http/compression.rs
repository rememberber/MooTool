use std::io::Read;

use flate2::read::{DeflateDecoder, MultiGzDecoder, ZlibDecoder};

use super::MAX_RESPONSE_BYTES;

// Keep the original Content-Encoding and Content-Length in the headers pane.
// Automatic decompression in the HTTP client would remove them.
pub(super) async fn decode(mut bytes: Vec<u8>, coding: String) -> Result<Vec<u8>, String> {
    if bytes.is_empty() || coding.is_empty() {
        return Ok(bytes);
    }
    tokio::task::spawn_blocking(move || {
        let coding = coding.to_ascii_lowercase();
        let layers: Vec<_> = coding.split(',').map(str::trim).collect();
        if layers.len() > 5
            || layers.iter().any(|layer| {
                !matches!(
                    *layer,
                    "br" | "gzip" | "x-gzip" | "deflate" | "x-deflate" | "identity"
                )
            })
        {
            return Ok(bytes);
        }
        for layer in layers.into_iter().rev() {
            let source = bytes.as_slice();
            bytes = match layer {
                "br" => read_bounded(brotli::Decompressor::new(source, 8192))?,
                "gzip" | "x-gzip" => read_bounded(MultiGzDecoder::new(source))?,
                "deflate" | "x-deflate" if source.first().is_some_and(|b| b & 15 == 8) => {
                    read_bounded(ZlibDecoder::new(source))?
                }
                "deflate" | "x-deflate" => read_bounded(DeflateDecoder::new(source))?,
                _ => continue,
            };
        }
        Ok(bytes)
    })
    .await
    .map_err(|_| "NETWORK")?
}

fn read_bounded(reader: impl Read) -> Result<Vec<u8>, String> {
    let mut decoded = Vec::new();
    reader
        .take(MAX_RESPONSE_BYTES as u64 + 1)
        .read_to_end(&mut decoded)
        .map_err(|_| "NETWORK")?;
    if decoded.len() > MAX_RESPONSE_BYTES {
        return Err("RESPONSE_TOO_LARGE".into());
    }
    Ok(decoded)
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::{
        Compression,
        read::{DeflateEncoder, GzEncoder, ZlibEncoder},
    };

    #[tokio::test]
    async fn decodes_layered_responses_in_reverse_order() {
        let original = "你好 MooTool".as_bytes();
        let mut compressed = Vec::new();
        let gzip = GzEncoder::new(original, Compression::fast());
        brotli::CompressorReader::new(gzip, 8192, 3, 20)
            .read_to_end(&mut compressed)
            .unwrap();
        assert_eq!(
            decode(compressed, "GZip, br".into()).await.unwrap(),
            original
        );
        for mut encoder in [
            Box::new(ZlibEncoder::new(original, Compression::fast())) as Box<dyn Read>,
            Box::new(DeflateEncoder::new(original, Compression::fast())),
        ] {
            let mut compressed = Vec::new();
            encoder.read_to_end(&mut compressed).unwrap();
            assert_eq!(
                decode(compressed, "deflate".into()).await.unwrap(),
                original
            );
        }
        assert!(decode(vec![1, 2], "gzip".into()).await.is_err());
        assert!(decode(vec![], "gzip".into()).await.unwrap().is_empty());
    }

    #[test]
    fn bounds_the_decompressed_size() {
        let bytes = std::io::repeat(0).take(MAX_RESPONSE_BYTES as u64 + 1);
        assert_eq!(read_bounded(bytes).unwrap_err(), "RESPONSE_TOO_LARGE");
    }
}
