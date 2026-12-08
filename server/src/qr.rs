use axum::{
    Json,
    http::{StatusCode, header},
    response::{IntoResponse, Response},
};
use image::{GrayImage, ImageFormat, Luma, imageops};
use qrcode::{EcLevel, QrCode, render::svg, types::QrError};
use serde::Deserialize;
use serde_json::json;

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Format {
    Svg,
    Png,
}

/// Error correction: higher levels survive more damage but make a denser code.
#[derive(Deserialize, Default)]
enum Ecc {
    L,
    #[default]
    M,
    Q,
    H,
}

#[derive(Deserialize)]
pub struct QrRequest {
    text: String,
    format: Format,
    /// Minimum width in px, clamped to 64..=2048.
    #[serde(default = "default_size")]
    size: u32,
    #[serde(default)]
    ecc: Ecc,
}

fn default_size() -> u32 {
    512
}

/// POST /api/qr — JSON body `{text, format: "svg"|"png", size?, ecc?: "L"|"M"|"Q"|"H"}`, returns the image.
pub async fn handler(Json(req): Json<QrRequest>) -> Response {
    match generate(&req) {
        Ok((mime, bytes)) => ([(header::CONTENT_TYPE, mime)], bytes).into_response(),
        Err(msg) => (StatusCode::BAD_REQUEST, Json(json!({ "error": msg }))).into_response(),
    }
}

fn generate(req: &QrRequest) -> Result<(&'static str, Vec<u8>), String> {
    if req.text.is_empty() {
        return Err("Enter some text or a URL.".into());
    }
    let level = match req.ecc {
        Ecc::L => EcLevel::L,
        Ecc::M => EcLevel::M,
        Ecc::Q => EcLevel::Q,
        Ecc::H => EcLevel::H,
    };
    let code = QrCode::with_error_correction_level(&req.text, level).map_err(|e| match e {
        QrError::DataTooLong => "Text is too long for a QR code at this error correction level.".to_string(),
        e => e.to_string(),
    })?;
    let size = req.size.clamp(64, 2048);
    Ok(match req.format {
        Format::Svg => ("image/svg+xml", code.render::<svg::Color>().min_dimensions(size, size).build().into_bytes()),
        Format::Png => {
            // Exactly the size asked for: the code as big as whole-pixel squares allow, in the middle of a white square.
            let code = code.render::<Luma<u8>>().max_dimensions(size, size).build();
            let side = size.max(code.width());
            let mut img = GrayImage::from_pixel(side, side, Luma([255]));
            imageops::overlay(&mut img, &code, ((side - code.width()) / 2) as i64, ((side - code.height()) / 2) as i64);
            let mut out = std::io::Cursor::new(Vec::new());
            img.write_to(&mut out, ImageFormat::Png).map_err(|e| e.to_string())?;
            ("image/png", out.into_inner())
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn req(text: &str, format: Format) -> QrRequest {
        QrRequest { text: text.into(), format, size: 300, ecc: Ecc::M }
    }

    #[test]
    fn renders_svg_png_and_rejects_bad_input() {
        let (mime, svg) = generate(&req("https://example.com", Format::Svg)).unwrap();
        assert_eq!(mime, "image/svg+xml");
        assert!(String::from_utf8(svg).unwrap().contains("<svg"));

        let (mime, png) = generate(&req("https://example.com", Format::Png)).unwrap();
        assert_eq!(mime, "image/png");
        let img = image::load_from_memory(&png).unwrap();
        assert_eq!((img.width(), img.height()), (300, 300));

        assert!(generate(&req("", Format::Png)).is_err());
        assert!(generate(&req(&"x".repeat(5000), Format::Svg)).unwrap_err().contains("too long"));
    }
}
