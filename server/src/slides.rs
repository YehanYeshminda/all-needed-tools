//! PowerPoint decks as slides of positioned boxes: text, pictures, tables and fills, with the layout, master and theme
//! behind each slide filled in (where its placeholders sit, how big their text is, what its theme colours are).

use std::{
    collections::HashMap,
    io::{Read, Seek},
};

use roxmltree::{Document, Node};
use serde::Serialize;
use serde_json::{Value, json};
use zip::ZipArchive;

use crate::office::{R, links, number, parse, picture, text_of};

const A: &str = "http://schemas.openxmlformats.org/drawingml/2006/main";
const P: &str = "http://schemas.openxmlformats.org/presentationml/2006/main";
const MAX_SLIDES: usize = 100;
const MAX_SHAPES: usize = 400;
/// Text with no size set anywhere is 18 pt, PowerPoint's own default.
const DEFAULT_PT: f64 = 18.0;

#[derive(Serialize, Debug)]
struct Slide {
    #[serde(skip_serializing_if = "Option::is_none")]
    background: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    picture: Option<String>,
    #[serde(skip_serializing_if = "no")]
    hidden: bool,
    shapes: Vec<Shape>,
}

/// A box on the slide. Positions and sizes are percentages of the slide's width (x, w) and height (y, h).
#[derive(Serialize, Debug, Default)]
struct Shape {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    #[serde(skip_serializing_if = "is_zero")]
    rot: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    fill: Option<String>,
    /// "ellipse" or "round" for those shapes; square otherwise.
    #[serde(skip_serializing_if = "Option::is_none")]
    round: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    picture: Option<String>,
    /// Where the text sits: "top", "middle" or "bottom".
    #[serde(skip_serializing_if = "Option::is_none")]
    anchor: Option<&'static str>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    paragraphs: Vec<Para>,
    #[serde(skip_serializing_if = "Option::is_none")]
    table: Option<Vec<Vec<TableCell>>>,
}

/// A paragraph; `size` (its empty height) and its runs' sizes are percentages of the slide's height.
#[derive(Serialize, Debug)]
struct Para {
    #[serde(skip_serializing_if = "Option::is_none")]
    align: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    bullet: Option<String>,
    #[serde(skip_serializing_if = "is_zero_u8")]
    level: u8,
    size: f64,
    runs: Vec<Run>,
}

#[derive(Serialize, Debug, PartialEq)]
struct Run {
    text: String,
    size: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    color: Option<String>,
    #[serde(skip_serializing_if = "no")]
    b: bool,
    #[serde(skip_serializing_if = "no")]
    i: bool,
    #[serde(skip_serializing_if = "no")]
    u: bool,
    #[serde(skip_serializing_if = "no")]
    s: bool,
}

#[derive(Serialize, Debug)]
struct TableCell {
    #[serde(skip_serializing_if = "Option::is_none")]
    span: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    rows: Option<u32>,
    /// Covered by a merged cell before it, so not drawn.
    #[serde(skip_serializing_if = "no")]
    merged: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    fill: Option<String>,
    paragraphs: Vec<Para>,
}

fn no(b: &bool) -> bool {
    !b
}
fn is_zero(f: &f64) -> bool {
    *f == 0.0
}
fn is_zero_u8(n: &u8) -> bool {
    *n == 0
}

/// Moves and scales boxes from a group's own coordinates into the slide's: x on the slide is x × sx + dx.
#[derive(Clone, Copy)]
struct Place {
    sx: f64,
    sy: f64,
    dx: f64,
    dy: f64,
}
const SLIDE: Place = Place { sx: 1.0, sy: 1.0, dx: 0.0, dy: 0.0 };

/// The slide behind a slide: its layout and master parts, and its theme's colours by every name a colour can go by.
struct Look<'a, 'i> {
    layout: Option<(&'a str, Node<'a, 'i>)>,
    master: Option<(&'a str, Node<'a, 'i>)>,
    colors: HashMap<String, String>,
}

struct Deck<'a, 'i, R> {
    zip: &'a mut ZipArchive<R>,
    docs: &'a HashMap<String, Document<'i>>,
    links: &'a HashMap<String, HashMap<String, (String, String)>>,
    default_style: Option<Node<'a, 'i>>,
    width: f64,
    height: f64,
    picture_bytes: usize,
}

pub(crate) fn deck<R: Read + Seek>(zip: &mut ZipArchive<R>) -> Result<Value, String> {
    const UNREADABLE: &str = "This PowerPoint file couldn't be read.";
    let pres_xml = text_of(zip, "ppt/presentation.xml").ok_or(UNREADABLE)?;
    let pres = parse(&pres_xml).ok_or(UNREADABLE)?;
    let root = pres.root_element();
    let size = child(root, P, "sldSz");
    let dim = |name, default| size.and_then(|s| s.attribute(name)).and_then(|v| v.parse::<f64>().ok()).filter(|v| *v > 0.0).unwrap_or(default);
    let (width, height) = (dim("cx", 12_192_000.0), dim("cy", 6_858_000.0));
    let pres_links = links(zip, "ppt/presentation.xml");
    let order: Vec<String> = child(root, P, "sldIdLst").into_iter().flat_map(|l| l.children()).filter_map(|s| pres_links.get(s.attribute((R, "id"))?)).map(|(_, path)| path.clone()).collect();

    // Read every part the slides need up front: each slide, its layout, master and theme, and what each links to.
    let mut texts: HashMap<String, String> = HashMap::new();
    let mut all_links: HashMap<String, HashMap<String, (String, String)>> = HashMap::new();
    for slide in order.iter().take(MAX_SLIDES) {
        let mut part = Some(slide.clone());
        for next in ["slideLayout", "slideMaster", "theme", ""] {
            let Some(path) = part.take() else { break };
            if !texts.contains_key(&path) {
                let Some(xml) = text_of(zip, &path) else { break };
                texts.insert(path.clone(), xml);
                all_links.insert(path.clone(), links(zip, &path));
            }
            part = all_links[&path].values().find(|(kind, _)| kind == next).map(|(_, p)| p.clone());
        }
    }
    let docs: HashMap<String, Document> = texts.iter().filter_map(|(path, xml)| Some((path.clone(), parse(xml)?))).collect();
    let mut deck = Deck { zip, docs: &docs, links: &all_links, default_style: child(root, P, "defaultTextStyle"), width, height, picture_bytes: 0 };
    let slides: Vec<Slide> = order.iter().take(MAX_SLIDES).filter_map(|path| deck.slide(path)).collect();
    Ok(json!({ "kind": "slides", "ratio": width / height, "slides": slides, "more_slides": order.len() > MAX_SLIDES }))
}

impl<'a, 'i, R: Read + Seek> Deck<'a, 'i, R> {
    fn part(&self, path: &str) -> Option<(&'a str, Node<'a, 'i>)> {
        let (key, doc) = self.docs.get_key_value(path)?;
        Some((key.as_str(), doc.root_element()))
    }

    fn linked(&self, from: &str, kind: &str) -> Option<&'a str> {
        self.links.get(from)?.values().find(|(k, _)| k == kind).map(|(_, p)| p.as_str())
    }

    fn slide(&mut self, path: &str) -> Option<Slide> {
        let (path, root) = self.part(path)?;
        let layout = self.linked(path, "slideLayout").and_then(|p| self.part(p));
        let master = layout.and_then(|(p, _)| self.linked(p, "slideMaster")).and_then(|p| self.part(p));
        let theme = master.and_then(|(p, _)| self.linked(p, "theme")).and_then(|p| self.part(p));
        let look = Look { layout, master, colors: colors(theme.map(|t| t.1), master.map(|m| m.1)) };

        let mut slide = Slide { background: None, picture: None, hidden: root.attribute("show") == Some("0"), shapes: vec![] };
        // The first of slide, layout and master that sets a background.
        for (part, node) in [Some((path, root)), layout, master].into_iter().flatten() {
            let Some(bg) = descend(node, &[(P, "cSld"), (P, "bg")]) else { continue };
            if let Some(pr) = child(bg, P, "bgPr") {
                slide.picture = child(pr, A, "blipFill").and_then(|f| self.blip(part, f));
                slide.background = fill(&look, pr);
            } else if let Some(reference) = child(bg, P, "bgRef") {
                slide.background = color(&look, reference);
            }
            break;
        }
        // Shapes drawn on the master and layout show on every slide, under its own, unless a slide or layout says not.
        let shows_master = |n: Node| n.attribute("showMasterSp") != Some("0");
        if shows_master(root) {
            if layout.is_none_or(|(_, l)| shows_master(l)) && let Some((part, node)) = master {
                self.shapes(&look, part, tree(node), SLIDE, false, &mut slide.shapes);
            }
            if let Some((part, node)) = layout {
                self.shapes(&look, part, tree(node), SLIDE, false, &mut slide.shapes);
            }
        }
        self.shapes(&look, path, tree(root), SLIDE, true, &mut slide.shapes);
        Some(slide)
    }

    /// The shapes in a shape tree or group, placed on the slide. The master's and layout's placeholders are only
    /// prompts ("Click to add title"), so they're left out there (`placeholders` false).
    fn shapes(&mut self, look: &Look<'a, 'i>, part: &str, tree: Option<Node<'a, 'i>>, place: Place, placeholders: bool, out: &mut Vec<Shape>) {
        let Some(tree) = tree else { return };
        for n in tree.children().filter(Node::is_element) {
            if out.len() >= MAX_SHAPES {
                return;
            }
            let name = n.tag_name().name();
            if !matches!(name, "sp" | "pic" | "graphicFrame" | "grpSp") {
                continue;
            }
            let ph = placeholder(n);
            if ph.is_some() && !placeholders {
                continue;
            }
            if name == "grpSp" {
                // A group's children are in its own coordinates (chOff, chExt), shown at its place on the slide (off, ext).
                let xfrm = descend(n, &[(P, "grpSpPr"), (A, "xfrm")]);
                let pair = |el: &str, a: &str, b: &str| xfrm.and_then(|x| child(x, A, el)).map(|e| (num(e, a), num(e, b)));
                let inner = match (pair("off", "x", "y"), pair("ext", "cx", "cy"), pair("chOff", "x", "y"), pair("chExt", "cx", "cy")) {
                    (Some((x, y)), Some((cx, cy)), Some((chx, chy)), Some((chcx, chcy))) if chcx > 0.0 && chcy > 0.0 => {
                        let (sx, sy) = (cx / chcx, cy / chcy);
                        Place { sx: sx * place.sx, sy: sy * place.sy, dx: (x - chx * sx) * place.sx + place.dx, dy: (y - chy * sy) * place.sy + place.dy }
                    }
                    _ => place,
                };
                self.shapes(look, part, Some(n), inner, placeholders, out);
                continue;
            }
            let (from_layout, from_master) = ph.map_or((None, None), |ph| inherited(look, ph));
            let own_xfrm = if name == "graphicFrame" { child(n, P, "xfrm") } else { descend(n, &[(P, "spPr"), (A, "xfrm")]) };
            let xfrm = own_xfrm.or_else(|| [from_layout, from_master].into_iter().flatten().find_map(|s| descend(s, &[(P, "spPr"), (A, "xfrm")])));
            let Some(xfrm) = xfrm else { continue };
            let (Some(off), Some(ext)) = (child(xfrm, A, "off"), child(xfrm, A, "ext")) else { continue };
            let pct = |v: f64, of: f64| (v / of * 10_000.0).round() / 100.0;
            let mut shape = Shape {
                x: pct(num(off, "x") * place.sx + place.dx, self.width),
                y: pct(num(off, "y") * place.sy + place.dy, self.height),
                w: pct(num(ext, "cx") * place.sx, self.width),
                h: pct(num(ext, "cy") * place.sy, self.height),
                rot: xfrm.attribute("rot").and_then(|r| r.parse::<f64>().ok()).map_or(0.0, |r| r / 60_000.0),
                ..Shape::default()
            };
            match name {
                "pic" => shape.picture = child(n, P, "blipFill").and_then(|f| self.blip(part, f)),
                "graphicFrame" => shape.table = descend(n, &[(A, "graphic"), (A, "graphicData"), (A, "tbl")]).map(|t| self.table(look, t)),
                _ => {
                    let pr = child(n, P, "spPr");
                    if let Some(pr) = pr {
                        shape.round = child(pr, A, "prstGeom").and_then(|g| match g.attribute("prst") {
                            Some("ellipse") => Some("ellipse"),
                            Some("roundRect") => Some("round"),
                            _ => None,
                        });
                        shape.picture = child(pr, A, "blipFill").and_then(|f| self.blip(part, f));
                    }
                    // Its own fill, or the theme style's when it sets none (and doesn't say "no fill").
                    shape.fill = pr.and_then(|pr| fill(look, pr));
                    if shape.fill.is_none() && pr.is_none_or(|pr| child(pr, A, "noFill").is_none()) {
                        shape.fill = descend(n, &[(P, "style"), (A, "fillRef")]).filter(|r| r.attribute("idx").is_some_and(|i| i != "0")).and_then(|r| color(look, r));
                    }
                    if let Some(body) = child(n, P, "txBody") {
                        let kind = ph.map_or("other", |p| kind(p.attribute("type").unwrap_or("")));
                        let mut styles: Vec<Node> = [Some(n), from_layout, from_master].into_iter().flatten().filter_map(|s| descend(s, &[(P, "txBody"), (A, "lstStyle")])).collect();
                        styles.extend(look.master.and_then(|(_, m)| child(m, P, "txStyles")).and_then(|t| child(t, P, &format!("{kind}Style"))));
                        styles.extend(self.default_style);
                        let props = [Some(n), from_layout, from_master].into_iter().flatten().filter_map(|s| descend(s, &[(P, "txBody"), (A, "bodyPr")]));
                        let props: Vec<Node> = props.collect();
                        shape.anchor = props.iter().find_map(|p| p.attribute("anchor")).map(|a| match a {
                            "ctr" => "middle",
                            "b" => "bottom",
                            _ => "top",
                        });
                        let scale = props.first().and_then(|p| child(*p, A, "normAutofit")).and_then(|f| f.attribute("fontScale")).and_then(|s| s.parse::<f64>().ok()).map_or(1.0, |s| s / 100_000.0);
                        shape.paragraphs = self.paragraphs(look, body, &styles, scale);
                    }
                }
            }
            if shape.picture.is_some() || shape.fill.is_some() || shape.table.is_some() || shape.paragraphs.iter().any(|p| !p.runs.is_empty()) {
                out.push(shape);
            }
        }
    }

    fn table(&self, look: &Look<'a, 'i>, tbl: Node<'a, 'i>) -> Vec<Vec<TableCell>> {
        let styles: Vec<Node> = self.default_style.into_iter().collect();
        children(tbl, A, "tr")
            .map(|tr| {
                children(tr, A, "tc")
                    .map(|tc| {
                        let attr = |name| tc.attribute(name).and_then(|v| v.parse::<u32>().ok()).filter(|n| *n > 1);
                        TableCell {
                            span: attr("gridSpan"),
                            rows: attr("rowSpan"),
                            merged: tc.attribute("hMerge") == Some("1") || tc.attribute("vMerge") == Some("1"),
                            fill: child(tc, A, "tcPr").and_then(|pr| fill(look, pr)),
                            paragraphs: child(tc, A, "txBody").map(|b| self.paragraphs(look, b, &styles, 1.0)).unwrap_or_default(),
                        }
                    })
                    .collect()
            })
            .collect()
    }

    /// A text body's paragraphs. Each setting comes from the paragraph or run itself, else the first of `styles` (the
    /// shape's own list style, its layout's and master's placeholder, the master's text styles, the deck's default) that has it.
    fn paragraphs(&self, look: &Look<'a, 'i>, body: Node<'a, 'i>, styles: &[Node<'a, 'i>], scale: f64) -> Vec<Para> {
        let size = |pt: f64| (pt * scale * 12_700.0 / self.height * 100_000.0).round() / 1000.0;
        let mut counts = [0u32; 9];
        children(body, A, "p")
            .map(|p| {
                let ppr = child(p, A, "pPr");
                let level = ppr.and_then(|x| x.attribute("lvl")).and_then(|v| v.parse::<usize>().ok()).unwrap_or(0).min(8);
                let levels: Vec<Node> = styles.iter().filter_map(|s| child(*s, A, &format!("lvl{}pPr", level + 1))).collect();
                let defaults = || levels.iter().filter_map(|l| child(*l, A, "defRPr"));
                let default_pt = defaults().find_map(|d| d.attribute("sz")).and_then(|v| v.parse::<f64>().ok()).map_or(DEFAULT_PT, |v| v / 100.0);
                let default_color = defaults().find_map(|d| child(d, A, "solidFill")).and_then(|f| color(look, f));
                let default_bold = defaults().find_map(|d| d.attribute("b")).is_some_and(|b| b == "1");
                let align = ppr.and_then(|x| x.attribute("algn")).or_else(|| levels.iter().find_map(|l| l.attribute("algn"))).and_then(|a| match a {
                    "ctr" => Some("center"),
                    "r" => Some("right"),
                    "just" | "dist" => Some("justify"),
                    _ => None,
                });

                let mut runs = vec![];
                for r in p.children().filter(|c| c.is_element() && c.tag_name().namespace() == Some(A)) {
                    let text = match r.tag_name().name() {
                        "r" | "fld" => child(r, A, "t").and_then(|t| t.text()).unwrap_or("").to_string(),
                        "br" => "\n".into(),
                        _ => continue,
                    };
                    let rpr = child(r, A, "rPr");
                    let flag = |name: &str, off: &[&str]| rpr.and_then(|x| x.attribute(name)).map(|v| !off.contains(&v));
                    runs.push(Run {
                        text,
                        size: size(rpr.and_then(|x| x.attribute("sz")).and_then(|v| v.parse::<f64>().ok()).map_or(default_pt, |v| v / 100.0)),
                        color: rpr.and_then(|x| child(x, A, "solidFill")).and_then(|f| color(look, f)).or_else(|| default_color.clone()),
                        b: flag("b", &["0", "false"]).unwrap_or(default_bold),
                        i: flag("i", &["0", "false"]).unwrap_or(false),
                        u: flag("u", &["none"]).unwrap_or(false),
                        s: flag("strike", &["noStrike"]).unwrap_or(false),
                    });
                }

                // Bullets come from the paragraph, or the first style that says anything about them.
                let says = |n: &Node| n.children().any(|c| matches!(c.tag_name().name(), "buNone" | "buChar" | "buAutoNum" | "buBlip"));
                let source = ppr.filter(says).or_else(|| levels.iter().copied().find(says));
                let auto = source.and_then(|s| child(s, A, "buAutoNum"));
                counts[level] = match auto {
                    Some(a) if counts[level] == 0 => a.attribute("startAt").and_then(|v| v.parse().ok()).unwrap_or(1),
                    Some(_) => counts[level] + 1,
                    None => 0,
                };
                counts[level + 1..].fill(0);
                let has_text = runs.iter().any(|r| !r.text.trim().is_empty());
                let bullet = source.filter(|_| has_text).and_then(|s| {
                    if let Some(a) = auto {
                        return Some(numbered(counts[level], a.attribute("type").unwrap_or("arabicPeriod")));
                    }
                    let ch = child(s, A, "buChar")?.attribute("char")?;
                    // Symbol fonts (Wingdings, StarBats…) draw letters and private-use characters as pictures; a plain dot stands in for them.
                    let font = child(s, A, "buFont");
                    let symbol = font.is_some_and(|f| f.attribute("charset") == Some("2") || f.attribute("typeface").is_some_and(|t| ["Wingdings", "Webdings", "Symbol", "Bats"].iter().any(|n| t.contains(n))))
                        || ch.chars().any(|c| ('\u{E000}'..='\u{F8FF}').contains(&c));
                    Some(if symbol { "•".into() } else { ch.to_string() })
                });
                let empty_pt = child(p, A, "endParaRPr").and_then(|e| e.attribute("sz")).and_then(|v| v.parse::<f64>().ok()).map_or(default_pt, |v| v / 100.0);
                Para { align, bullet, level: level as u8, size: size(empty_pt), runs }
            })
            .collect()
    }

    /// The picture a fill or picture shape shows, as a data URL.
    fn blip(&mut self, part: &str, fill: Node) -> Option<String> {
        let id = child(fill, A, "blip")?.attribute((R, "embed"))?;
        let links = self.links;
        let (_, path) = links.get(part)?.get(id)?;
        picture(self.zip, path, &mut self.picture_bytes)
    }
}

/// "3." for arabicPeriod, "c)" for alphaLcParenR, "(iii)" for romanLcParenBoth…
fn numbered(n: u32, scheme: &str) -> String {
    let format = [("arabic", "decimal"), ("alphaLc", "lowerLetter"), ("alphaUc", "upperLetter"), ("romanLc", "lowerRoman"), ("romanUc", "upperRoman")].iter().find(|(p, _)| scheme.starts_with(p)).map_or("decimal", |(_, f)| f);
    let n = number(n, format);
    if scheme.ends_with("ParenBoth") {
        format!("({n})")
    } else if scheme.ends_with("ParenR") {
        format!("{n})")
    } else if scheme.ends_with("Plain") {
        n
    } else {
        format!("{n}.")
    }
}

/// Which master text style a placeholder's text takes.
fn kind(placeholder_type: &str) -> &'static str {
    match placeholder_type {
        "title" | "ctrTitle" => "title",
        "dt" | "ftr" | "sldNum" | "hdr" => "other",
        _ => "body",
    }
}

/// The layout's and master's placeholders a slide's placeholder stands in for: by number on the layout, else by type.
fn inherited<'a, 'i>(look: &Look<'a, 'i>, ph: Node) -> (Option<Node<'a, 'i>>, Option<Node<'a, 'i>>) {
    fn same(t: &str) -> &str {
        match t {
            "ctrTitle" => "title",
            "subTitle" | "obj" | "" => "body",
            t => t,
        }
    }
    let ty = same(ph.attribute("type").unwrap_or(""));
    let idx = ph.attribute("idx");
    let find = |root: Option<(&'a str, Node<'a, 'i>)>, by_idx: bool| {
        let shapes: Vec<Node<'a, 'i>> = tree(root?.1)?.children().filter(|n| placeholder(*n).is_some()).collect();
        let by_number = by_idx.then(|| idx.and_then(|i| shapes.iter().copied().find(|s| placeholder(*s).and_then(|p| p.attribute("idx")) == Some(i)))).flatten();
        by_number.or_else(|| shapes.iter().copied().find(|s| placeholder(*s).is_some_and(|p| same(p.attribute("type").unwrap_or("")) == ty)))
    };
    let layout = find(look.layout, true);
    let master_ph = layout.and_then(placeholder).map_or(ty, |p| same(p.attribute("type").unwrap_or("")));
    let master = look.master.and_then(|(_, m)| tree(m)).and_then(|t| t.children().find(|n| placeholder(*n).is_some_and(|p| same(p.attribute("type").unwrap_or("")) == master_ph)));
    (layout, master)
}

/// A shape's placeholder settings, if it's a placeholder: in its nvSpPr, nvPicPr or nvGraphicFramePr.
fn placeholder<'a, 'i>(shape: Node<'a, 'i>) -> Option<Node<'a, 'i>> {
    let nv = shape.children().find(|c| c.is_element() && c.tag_name().name().starts_with("nv"))?;
    child(child(nv, P, "nvPr")?, P, "ph")
}

fn tree<'a, 'i>(part_root: Node<'a, 'i>) -> Option<Node<'a, 'i>> {
    descend(part_root, &[(P, "cSld"), (P, "spTree")])
}

/// The theme's colours under every name a colour can be given by: its own (dk1, accent1…) and the master's (tx1, bg1…).
fn colors(theme: Option<Node>, master: Option<Node>) -> HashMap<String, String> {
    let mut out = HashMap::new();
    if let Some(scheme) = theme.and_then(|t| descend(t, &[(A, "themeElements"), (A, "clrScheme")])) {
        for c in scheme.children().filter(Node::is_element) {
            let value = c.children().find_map(|v| match v.tag_name().name() {
                "srgbClr" => v.attribute("val"),
                "sysClr" => v.attribute("lastClr"),
                _ => None,
            });
            if let Some(v) = value {
                out.insert(c.tag_name().name().to_string(), format!("#{v}"));
            }
        }
    }
    let map = master.and_then(|m| child(m, P, "clrMap"));
    for (alias, usual) in [("bg1", "lt1"), ("tx1", "dk1"), ("bg2", "lt2"), ("tx2", "dk2")] {
        let target = map.and_then(|m| m.attribute(alias)).unwrap_or(usual);
        if let Some(v) = out.get(target).cloned() {
            out.insert(alias.into(), v);
        }
    }
    out
}

/// The colour inside a fill or colour reference: given outright, or by its name in the theme.
// ponytail: tints and shades (lumMod, tint…) are left out, so a "lighter accent" shows as the accent itself.
fn color(look: &Look, holder: Node) -> Option<String> {
    holder.children().find_map(|c| match c.tag_name().name() {
        "srgbClr" => c.attribute("val").map(|v| format!("#{v}")),
        "sysClr" => c.attribute("lastClr").map(|v| format!("#{v}")),
        "schemeClr" => look.colors.get(c.attribute("val")?).cloned(),
        "prstClr" => c.attribute("val").map(str::to_string),
        _ => None,
    })
}

/// The colour of a shape's or background's fill: solid, or a gradient's first colour.
fn fill(look: &Look, holder: Node) -> Option<String> {
    if let Some(solid) = child(holder, A, "solidFill") {
        return color(look, solid);
    }
    let first_stop = descend(holder, &[(A, "gradFill"), (A, "gsLst")])?.children().find(Node::is_element)?;
    color(look, first_stop)
}

fn num(n: Node, attr: &str) -> f64 {
    n.attribute(attr).and_then(|v| v.parse().ok()).unwrap_or(0.0)
}

fn child<'a, 'i>(n: Node<'a, 'i>, ns: &str, name: &str) -> Option<Node<'a, 'i>> {
    n.children().find(|c| c.is_element() && c.tag_name().name() == name && c.tag_name().namespace() == Some(ns))
}

fn children<'a, 'i>(n: Node<'a, 'i>, ns: &'static str, name: &'static str) -> impl Iterator<Item = Node<'a, 'i>> {
    n.children().filter(move |c| c.is_element() && c.tag_name().name() == name && c.tag_name().namespace() == Some(ns))
}

fn descend<'a, 'i>(mut n: Node<'a, 'i>, path: &[(&str, &str)]) -> Option<Node<'a, 'i>> {
    for (ns, name) in path {
        n = child(n, ns, name)?;
    }
    Some(n)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Cursor, Write};
    use zip::{ZipWriter, write::SimpleFileOptions};

    const NS: &str = r#"xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main""#;
    const REL: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

    fn rels(links: &[(&str, &str, &str)]) -> String {
        let items: String = links.iter().map(|(id, kind, target)| format!(r#"<Relationship Id="{id}" Type="{REL}/{kind}" Target="{target}"/>"#)).collect();
        format!(r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">{items}</Relationships>"#)
    }

    #[test]
    fn draws_slides_with_what_their_layout_master_and_theme_give_them() {
        let pres = format!(r#"<p:presentation {NS}><p:sldIdLst><p:sldId id="256" r:id="rId2"/></p:sldIdLst><p:sldSz cx="1000" cy="500"/></p:presentation>"#);
        let theme = format!(r#"<a:theme {NS}><a:themeElements><a:clrScheme name="x"><a:dk1><a:srgbClr val="111111"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:accent1><a:srgbClr val="2B4EFF"/></a:accent1></a:clrScheme></a:themeElements></a:theme>"#);
        let master = format!(
            r#"<p:sldMaster {NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:schemeClr val="accent1"/></a:solidFill></p:bgPr></p:bg><p:spTree>
              <p:sp><p:nvSpPr><p:cNvPr id="2" name="t"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1000" cy="100"/></a:xfrm></p:spPr><p:txBody><a:bodyPr anchor="ctr"/><a:p><a:r><a:t>Click to add title</a:t></a:r></a:p></p:txBody></p:sp>
              <p:sp><p:nvSpPr><p:cNvPr id="3" name="logo box"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="900" y="450"/><a:ext cx="100" cy="50"/></a:xfrm><a:solidFill><a:srgbClr val="FF6B2C"/></a:solidFill></p:spPr></p:sp>
            </p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1"/>
            <p:txStyles><p:titleStyle><a:lvl1pPr algn="ctr"><a:defRPr sz="4000"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill></a:defRPr></a:lvl1pPr></p:titleStyle>
            <p:bodyStyle><a:lvl1pPr><a:buChar char="•"/><a:defRPr sz="2000"/></a:lvl1pPr><a:lvl2pPr><a:buChar char="–"/><a:defRPr sz="1600"/></a:lvl2pPr></p:bodyStyle><p:otherStyle/></p:txStyles></p:sldMaster>"#
        );
        let layout = format!(
            r#"<p:sldLayout {NS}><p:cSld><p:spTree>
              <p:sp><p:nvSpPr><p:cNvPr id="2" name="b"/><p:cNvSpPr/><p:nvPr><p:ph idx="1"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="100" y="150"/><a:ext cx="800" cy="300"/></a:xfrm></p:spPr></p:sp>
            </p:spTree></p:cSld></p:sldLayout>"#
        );
        let slide = format!(
            r#"<p:sld {NS}><p:cSld><p:spTree>
              <p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:p><a:r><a:rPr lang="en" b="1"/><a:t>Plans</a:t></a:r></a:p></p:txBody></p:sp>
              <p:sp><p:nvSpPr><p:cNvPr id="3" name="Body"/><p:cNvSpPr/><p:nvPr><p:ph idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/>
                <a:p><a:r><a:t>Grow</a:t></a:r></a:p><a:p><a:pPr lvl="1"/><a:r><a:t>North</a:t></a:r></a:p>
                <a:p><a:pPr><a:buFont typeface="StarBats" charset="2"/><a:buChar char="&#xF095;"/></a:pPr><a:r><a:t>Symbol</a:t></a:r></a:p>
                <a:p><a:pPr><a:buFont typeface="+mj-lt"/><a:buAutoNum type="arabicPeriod"/></a:pPr><a:r><a:t>One</a:t></a:r></a:p><a:p><a:pPr><a:buAutoNum type="arabicPeriod"/></a:pPr><a:r><a:t>Two</a:t></a:r></a:p>
              </p:txBody></p:sp>
              <p:grpSp><p:nvGrpSpPr><p:cNvPr id="4" name="g"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="500" y="250"/><a:ext cx="200" cy="100"/><a:chOff x="0" y="0"/><a:chExt cx="100" cy="50"/></a:xfrm></p:grpSpPr>
                <p:pic><p:nvPicPr><p:cNvPr id="5" name="pic"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId9"/></p:blipFill><p:spPr><a:xfrm><a:off x="50" y="0"/><a:ext cx="50" cy="50"/></a:xfrm></p:spPr></p:pic>
              </p:grpSp>
            </p:spTree></p:cSld></p:sld>"#
        );
        let png: &[u8] = b"\x89PNG\r\n\x1a\n";
        let files: Vec<(&str, Vec<u8>)> = vec![
            ("ppt/presentation.xml", pres.into_bytes()),
            ("ppt/_rels/presentation.xml.rels", rels(&[("rId2", "slide", "slides/slide1.xml")]).into_bytes()),
            ("ppt/slides/slide1.xml", slide.into_bytes()),
            ("ppt/slides/_rels/slide1.xml.rels", rels(&[("rId1", "slideLayout", "../slideLayouts/slideLayout2.xml"), ("rId9", "image", "../media/image1.png")]).into_bytes()),
            ("ppt/slideLayouts/slideLayout2.xml", layout.into_bytes()),
            ("ppt/slideLayouts/_rels/slideLayout2.xml.rels", rels(&[("rId1", "slideMaster", "../slideMasters/slideMaster1.xml")]).into_bytes()),
            ("ppt/slideMasters/slideMaster1.xml", master.into_bytes()),
            ("ppt/slideMasters/_rels/slideMaster1.xml.rels", rels(&[("rId1", "theme", "../theme/theme1.xml")]).into_bytes()),
            ("ppt/theme/theme1.xml", theme.into_bytes()),
            ("ppt/media/image1.png", png.to_vec()),
        ];
        let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
        for (name, bytes) in &files {
            zip.start_file(*name, SimpleFileOptions::default()).unwrap();
            zip.write_all(bytes).unwrap();
        }
        let file = zip.finish().unwrap().into_inner();

        let v = deck(&mut ZipArchive::new(Cursor::new(file.as_slice())).unwrap()).unwrap();
        assert_eq!((v["kind"].as_str(), v["ratio"].as_f64()), (Some("slides"), Some(2.0)));
        let slide = &v["slides"][0];
        assert_eq!(slide["background"], "#2B4EFF"); // the master's, in the theme's accent
        let shapes = slide["shapes"].as_array().unwrap();
        // The master's logo box (not its title prompt), then the slide's own shapes.
        assert_eq!((shapes[0]["x"].as_f64(), shapes[0]["fill"].as_str()), (Some(90.0), Some("#FF6B2C")));
        let title = &shapes[1];
        assert_eq!((title["x"].as_f64(), title["w"].as_f64(), title["h"].as_f64(), title["anchor"].as_str()), (Some(0.0), Some(100.0), Some(20.0), Some("middle")));
        let run = &title["paragraphs"][0]["runs"][0];
        assert_eq!((run["text"].as_str(), run["b"].as_bool(), run["color"].as_str()), (Some("Plans"), Some(true), Some("#111111")));
        assert_eq!(run["size"].as_f64(), Some(101_600.0)); // 40 pt is 508,000 EMU, on a test slide only 500 EMU high
        assert_eq!(title["paragraphs"][0]["align"], "center");
        let body = &shapes[2];
        assert_eq!((body["x"].as_f64(), body["y"].as_f64()), (Some(10.0), Some(30.0))); // where the layout puts placeholder 1
        let bullets: Vec<_> = body["paragraphs"].as_array().unwrap().iter().map(|p| p["bullet"].as_str().unwrap()).collect();
        assert_eq!(bullets, ["•", "–", "•", "1.", "2."]);
        assert_eq!(body["paragraphs"][1]["level"], 1);
        // The group doubles its picture and moves it to the group's place.
        let pic = &shapes[3];
        assert_eq!((pic["x"].as_f64(), pic["y"].as_f64(), pic["w"].as_f64(), pic["h"].as_f64()), (Some(60.0), Some(50.0), Some(10.0), Some(20.0)));
        assert!(pic["picture"].as_str().unwrap().starts_with("data:image/png;base64,"));
    }
}
