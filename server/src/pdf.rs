use std::collections::HashSet;

use axum::{
    Json,
    body::Bytes,
    extract::Multipart,
    http::{StatusCode, header},
    response::{IntoResponse, Response},
};
use lopdf::{Bookmark, Dictionary, Document, Object, ObjectId, dictionary};
use serde_json::json;
use tokio::sync::Semaphore;

// ponytail: fixed 4 concurrent merges (each holds every input parsed in memory); tune to the deploy box.
static JOBS: Semaphore = Semaphore::const_new(4);
pub const MAX_TOTAL_BYTES: usize = 50 * 1024 * 1024;
pub const MAX_FILES: usize = 30;

fn error(status: StatusCode, msg: impl Into<String>) -> Response {
    (status, Json(json!({ "error": msg.into() }))).into_response()
}

/// POST /api/pdf/merge — multipart form, one `files` part per PDF, merged in the order sent.
pub async fn handler(mut form: Multipart) -> Response {
    let mut files = Vec::new();
    loop {
        match form.next_field().await {
            Ok(Some(field)) => {
                let name = field.file_name().unwrap_or("document.pdf").to_string();
                match field.bytes().await {
                    Ok(bytes) => files.push((name, bytes)),
                    Err(e) => return upload_error(e),
                }
                if files.len() > MAX_FILES {
                    return error(StatusCode::BAD_REQUEST, format!("You can merge up to {MAX_FILES} files at once."));
                }
            }
            Ok(None) => break,
            Err(e) => return upload_error(e),
        }
    }
    if files.len() < 2 {
        return error(StatusCode::BAD_REQUEST, "Add at least two PDF files to merge.");
    }

    let _permit = JOBS.acquire().await.expect("semaphore is never closed");
    match tokio::task::spawn_blocking(move || merge(&files)).await {
        Ok(Ok(pdf)) => ([(header::CONTENT_TYPE, "application/pdf")], pdf).into_response(),
        Ok(Err(msg)) => error(StatusCode::BAD_REQUEST, msg),
        Err(_) => error(StatusCode::INTERNAL_SERVER_ERROR, "Could not merge these files."),
    }
}

fn upload_error(e: axum::extract::multipart::MultipartError) -> Response {
    if e.status() == StatusCode::PAYLOAD_TOO_LARGE {
        return error(StatusCode::PAYLOAD_TOO_LARGE, "Files are over 50 MB in total. Remove some and try again.");
    }
    error(e.status(), e.body_text())
}

/// Appends every page of every file, in order, into one new document with a bookmark per file.
fn merge(files: &[(String, Bytes)]) -> Result<Vec<u8>, String> {
    let mut out = Document::with_version("1.7");
    let pages_id = out.new_object_id();
    let mut kids: Vec<ObjectId> = Vec::new();
    let mut bookmarks = Vec::new();

    for (name, bytes) in files {
        let locked = || format!("{name} is password-protected. Remove the password and try again.");
        let mut doc = Document::load_mem(bytes).map_err(|e| match e {
            lopdf::Error::InvalidPassword | lopdf::Error::Decryption(_) => locked(),
            _ => format!("{name} isn't a valid PDF or is damaged."),
        })?;
        // lopdf opens PDFs that only restrict editing (empty open-password) itself; if it couldn't, it loads them still locked.
        if doc.is_encrypted() && !doc.was_encrypted() {
            return Err(locked());
        }

        // Pages can inherit size, rotation and fonts from the tree we're about to drop: copy them onto each page.
        for id in doc.get_pages().into_values() {
            let page = with_inherited_attributes(&doc, id).map_err(|_| format!("{name} has a damaged page."))?;
            doc.objects.insert(id, Object::Dictionary(page));
        }
        // Give this file's objects IDs that can't collide with the files before it.
        doc.renumber_objects_with(out.max_id + 1);
        out.max_id = doc.max_id;

        let pages: Vec<ObjectId> = doc.get_pages().into_values().collect();
        let Some(&first) = pages.first() else {
            return Err(format!("{name} has no pages."));
        };
        for (id, object) in doc.objects {
            // The file's own catalog and page tree are replaced by the merged ones.
            if !matches!(object.type_name(), Ok(b"Catalog" | b"Pages")) {
                out.objects.insert(id, object);
            }
        }
        for &id in &pages {
            out.get_dictionary_mut(id).map_err(|e| e.to_string())?.set("Parent", pages_id);
        }
        let title = name.strip_suffix(".pdf").or_else(|| name.strip_suffix(".PDF")).unwrap_or(name);
        bookmarks.push((title.to_string(), first));
        kids.extend(pages);
    }

    let count = kids.len() as i64;
    out.objects.insert(
        pages_id,
        dictionary! {
            "Type" => "Pages",
            "Kids" => kids.into_iter().map(Object::Reference).collect::<Vec<_>>(),
            "Count" => count,
        }
        .into(),
    );
    let catalog_id = out.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages_id });
    out.trailer.set("Root", catalog_id);

    for (title, page) in bookmarks {
        out.add_bookmark(Bookmark::new(title, [0.0; 3], 0, page), None);
    }
    if let Some(outline) = out.build_outline() {
        out.catalog_mut().map_err(|e| e.to_string())?.set("Outlines", outline);
    }

    out.prune_objects(); // drops what only the old catalogs used (forms, name trees)
    out.compress();
    let mut pdf = Vec::new();
    out.save_to(&mut pdf).map_err(|e| e.to_string())?;
    Ok(pdf)
}

/// The page dictionary with MediaBox, CropBox, Resources and Rotate resolved through its parents.
fn with_inherited_attributes(doc: &Document, page_id: ObjectId) -> lopdf::Result<Dictionary> {
    let mut page = doc.get_dictionary(page_id)?.clone();
    let letter = || Object::Array(vec![0.into(), 0.into(), 612.into(), 792.into()]);
    let media_box = inherited(doc, page_id, b"MediaBox")?.unwrap_or_else(letter);
    page.set("CropBox", inherited(doc, page_id, b"CropBox")?.unwrap_or_else(|| media_box.clone()));
    page.set("MediaBox", media_box);
    page.set("Resources", inherited(doc, page_id, b"Resources")?.unwrap_or_else(|| Dictionary::new().into()));
    page.set("Rotate", inherited(doc, page_id, b"Rotate")?.unwrap_or(Object::Integer(0)));
    Ok(page)
}

fn inherited(doc: &Document, page_id: ObjectId, key: &[u8]) -> lopdf::Result<Option<Object>> {
    let mut current = page_id;
    let mut seen = HashSet::new();
    while seen.insert(current) {
        let node = doc.get_dictionary(current)?;
        if let Ok(value) = node.get(key)
            && !matches!(doc.dereference(value), Ok((_, Object::Null)) | Err(_))
        {
            return Ok(Some(value.clone()));
        }
        match node.get(b"Parent").and_then(Object::as_reference) {
            Ok(parent) => current = parent,
            Err(_) => return Ok(None),
        }
    }
    Err(lopdf::Error::ReferenceCycle(current))
}

#[cfg(test)]
mod tests {
    use super::*;
    use lopdf::{Stream, content::{Content, Operation}};

    /// A PDF whose pages say "<label> page N", with size and font inherited from the page tree.
    fn sample(label: &str, pages: usize, width: i64) -> Bytes {
        let mut doc = Document::with_version("1.5");
        let pages_id = doc.new_object_id();
        let font = doc.add_object(dictionary! { "Type" => "Font", "Subtype" => "Type1", "BaseFont" => "Helvetica" });
        let kids: Vec<Object> = (1..=pages)
            .map(|n| {
                let ops = vec![
                    Operation::new("BT", vec![]),
                    Operation::new("Tf", vec!["F1".into(), 24.into()]),
                    Operation::new("Td", vec![50.into(), 700.into()]),
                    Operation::new("Tj", vec![Object::string_literal(format!("{label} page {n}"))]),
                    Operation::new("ET", vec![]),
                ];
                let content = doc.add_object(Stream::new(dictionary! {}, Content { operations: ops }.encode().unwrap()));
                doc.add_object(dictionary! { "Type" => "Page", "Parent" => pages_id, "Contents" => content }).into()
            })
            .collect();
        doc.objects.insert(
            pages_id,
            dictionary! {
                "Type" => "Pages", "Kids" => kids, "Count" => pages as i64,
                "MediaBox" => vec![0.into(), 0.into(), width.into(), 792.into()],
                "Resources" => dictionary! { "Font" => dictionary! { "F1" => font } },
            }
            .into(),
        );
        let catalog = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages_id });
        doc.trailer.set("Root", catalog);
        let mut out = Vec::new();
        doc.save_to(&mut out).unwrap();
        out.into()
    }

    #[test]
    fn merges_in_order_keeps_inherited_attributes_and_bookmarks_each_file() {
        let files = vec![
            ("intro.pdf".to_string(), sample("A", 2, 612)),
            ("appendix.pdf".to_string(), sample("B", 3, 842)),
            ("intro.pdf".to_string(), sample("A", 2, 612)), // same file twice must not collide
        ];
        let merged = Document::load_mem(&merge(&files).unwrap()).unwrap();
        let pages = merged.get_pages();
        assert_eq!(pages.len(), 7);

        let text: Vec<String> = (1..=7).map(|n| merged.extract_text(&[n]).unwrap().trim().to_string()).collect();
        assert_eq!(text, ["A page 1", "A page 2", "B page 1", "B page 2", "B page 3", "A page 1", "A page 2"]);

        // Page 3 came from the 842-wide file; its inherited MediaBox must have been copied onto it.
        let page3 = merged.get_dictionary(pages[&3]).unwrap();
        assert_eq!(page3.get(b"MediaBox").unwrap().as_array().unwrap()[2].as_i64().unwrap(), 842);

        let toc = merged.get_toc().unwrap();
        let titles: Vec<_> = toc.toc.iter().map(|t| (t.title.as_str(), t.page)).collect();
        assert_eq!(titles, [("intro", 1), ("appendix", 3), ("intro", 6)]);
    }

    #[test]
    fn rejects_garbage_with_the_file_name() {
        let files = vec![("good.pdf".to_string(), sample("A", 1, 612)), ("notes.txt".to_string(), Bytes::from_static(b"hello"))];
        assert!(merge(&files).unwrap_err().contains("notes.txt"));
    }
}
