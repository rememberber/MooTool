//! Conservative local format conversion; no external XML entities, no YAML aliases/tags.
use super::{MAX_OUTPUT, bounded};
use quick_xml::{
    Reader, escape,
    events::{BytesStart, Event},
};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::BTreeMap;
const MAX_NODES: usize = 10_000;
const MAX_DEPTH: usize = 48;
const MAX_YAML: usize = 128 * 1024;

pub fn json_to_yaml(input: &str) -> Result<String, String> {
    bounded(input)?;
    let value: Value = serde_json::from_str(input).map_err(|e| e.to_string())?;
    let mut count = 0;
    check_json(&value, 0, &mut count)?;
    let result = serde_yaml_ng::to_string(&value).map_err(|e| e.to_string())?;
    cap(result)
}
fn check_json(v: &Value, depth: usize, count: &mut usize) -> Result<(), String> {
    *count += 1;
    if *count > MAX_NODES || depth > MAX_DEPTH {
        return Err("Structured value exceeds size/depth limit.".into());
    }
    match v {
        Value::Object(o) => {
            for (_, v) in o {
                check_json(v, depth + 1, count)?;
            }
        }
        Value::Array(a) => {
            for v in a {
                check_json(v, depth + 1, count)?;
            }
        }
        _ => (),
    }
    Ok(())
}
pub fn yaml_to_json(input: &str) -> Result<String, String> {
    if input.len() > MAX_YAML {
        return Err("YAML conversion is limited to 128 KiB.".into());
    }
    // JSON is a safe YAML subset. For YAML text, reject ambiguous anchor/alias/tag
    // tokens before parsing, even if they might occur inside a quoted scalar.
    // This conservative rule prevents alias expansion and custom types.
    if serde_json::from_str::<Value>(input).is_err() {
        let risky = regex::Regex::new(r"(?m)(^|[\s\[\]{},:])[&*!]").map_err(|e| e.to_string())?;
        if risky.is_match(input) {
            return Err(
                "YAML aliases, anchors, custom tags or ambiguous marker tokens are not supported."
                    .into(),
            );
        }
    }
    let value: serde_yaml_ng::Value = serde_yaml_ng::from_str(input).map_err(|e| e.to_string())?;
    let mut count = 0;
    fn convert(v: serde_yaml_ng::Value, depth: usize, count: &mut usize) -> Result<Value, String> {
        use serde_yaml_ng::Value as Y;
        *count += 1;
        if *count > MAX_NODES || depth > MAX_DEPTH {
            return Err("YAML node/depth limit exceeded.".into());
        }
        Ok(match v {
            Y::Null => Value::Null,
            Y::Bool(b) => Value::Bool(b),
            Y::Number(n) => {
                let repr = n.to_string();
                let parsed = serde_json::from_str::<Value>(&repr)
                    .map_err(|_| "Nonfinite or unsupported YAML number.")?;
                if !parsed.is_number() {
                    return Err("Invalid YAML number.".into());
                }
                parsed
            }
            Y::String(s) => Value::String(s),
            Y::Sequence(a) => Value::Array(
                a.into_iter()
                    .map(|v| convert(v, depth + 1, count))
                    .collect::<Result<_, _>>()?,
            ),
            Y::Mapping(m) => {
                let mut out = Map::new();
                for (k, v) in m {
                    let Y::String(k) = k else {
                        return Err("JSON requires string mapping keys.".into());
                    };
                    let value = convert(v, depth + 1, count)?;
                    if out.insert(k, value).is_some() {
                        return Err("Duplicate mapping key.".into());
                    }
                }
                Value::Object(out)
            }
            Y::Tagged(_) => return Err("Custom YAML tags are unsupported.".into()),
        })
    }
    cap(serde_json::to_string_pretty(&convert(value, 0, &mut count)?).map_err(|e| e.to_string())?)
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct XmlElement {
    name: String,
    attributes: BTreeMap<String, String>,
    children: Vec<XmlChild>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(untagged)]
enum XmlChild {
    Text(String),
    Element(XmlElement),
}
fn valid_name(s: &str) -> bool {
    fn valid_part(s: &str) -> bool {
        let mut c = s.chars();
        c.next().is_some_and(|c| c == '_' || c.is_alphabetic())
            && c.all(|c| c.is_alphanumeric() || matches!(c, '_' | '-' | '.'))
    }
    s.len() <= 256 && s.split(':').count() <= 2 && s.split(':').all(valid_part)
}
fn xml_chars(s: &str) -> bool {
    s.chars().all(|c| {
        matches!(c, '\t' | '\n' | '\r')
            || (('\u{20}'..='\u{D7FF}').contains(&c)
                || ('\u{E000}'..='\u{FFFD}').contains(&c)
                || ('\u{10000}'..='\u{10FFFF}').contains(&c))
    })
}
fn parse_element(e: &BytesStart<'_>) -> Result<XmlElement, String> {
    let name = e.name().as_ref().to_owned();
    if !valid_name(&name) {
        return Err("Invalid or unsupported XML element name.".into());
    }
    let mut attributes = BTreeMap::new();
    for a in e.attributes() {
        let a = a.map_err(|e| e.to_string())?;
        let key = a.key.as_ref().to_owned();
        if !valid_name(&key) {
            return Err("Invalid XML attribute name.".into());
        }
        let value = a
            .normalized_value(quick_xml::XmlVersion::Implicit1_0)
            .map_err(|e| e.to_string())?
            .into_owned();
        if !xml_chars(&value) || attributes.insert(key, value).is_some() {
            return Err("Invalid XML attribute.".into());
        }
        if attributes.len() > 256 {
            return Err("Too many XML attributes.".into());
        }
    }
    Ok(XmlElement {
        name,
        attributes,
        children: Vec::new(),
    })
}
fn push_element(
    stack: &mut [XmlElement],
    root: &mut Option<XmlElement>,
    element: XmlElement,
) -> Result<(), String> {
    if let Some(parent) = stack.last_mut() {
        parent.children.push(XmlChild::Element(element));
    } else if root.replace(element).is_some() {
        return Err("Multiple XML roots.".into());
    }
    Ok(())
}
fn push_text(stack: &mut [XmlElement], text: String) -> Result<(), String> {
    if !xml_chars(&text) {
        return Err("Invalid XML text character.".into());
    }
    if let Some(parent) = stack.last_mut() {
        if let Some(XmlChild::Text(previous)) = parent.children.last_mut() {
            previous.push_str(&text)
        } else if !text.is_empty() {
            parent.children.push(XmlChild::Text(text));
        }
    } else if !text.trim().is_empty() {
        return Err("Text outside XML root.".into());
    }
    Ok(())
}
pub fn xml_to_json(input: &str) -> Result<String, String> {
    bounded(input)?;
    let mut reader = Reader::from_str(input);
    let mut stack = Vec::new();
    let mut root = None;
    let mut count = 0;
    loop {
        let event = reader.read_event().map_err(|e| e.to_string())?;
        if matches!(event, Event::Eof) {
            break;
        }
        count += 1;
        if count > MAX_NODES || stack.len() > MAX_DEPTH {
            return Err("XML event/depth limit exceeded.".into());
        }
        match event {
            Event::Start(e) => stack.push(parse_element(&e)?),
            Event::Empty(e) => push_element(&mut stack, &mut root, parse_element(&e)?)?,
            Event::End(_) => {
                let element = stack.pop().ok_or("Unexpected XML end tag.")?;
                push_element(&mut stack, &mut root, element)?;
            }
            Event::Text(e) => push_text(
                &mut stack,
                escape::unescape(e.as_ref())
                    .map_err(|e| e.to_string())?
                    .into_owned(),
            )?,
            Event::CData(e) => push_text(&mut stack, e.as_ref().to_owned())?,
            Event::GeneralRef(e) => {
                let text = escape::unescape(&format!("&{};", e.as_ref()))
                    .map_err(|_| "Unknown XML entity; external/custom entities are prohibited.")?
                    .into_owned();
                push_text(&mut stack, text)?;
            }
            Event::Comment(_) => (), // comments are intentionally omitted
            Event::Decl(_) => (),
            Event::DocType(_) | Event::PI(_) => {
                return Err("DTD and processing instructions are not supported.".into());
            }
            Event::Eof => break,
        }
    }
    if !stack.is_empty() {
        return Err("Unclosed XML element.".into());
    }
    let root = root.ok_or("Missing XML root.")?;
    cap(serde_json::to_string_pretty(&root).map_err(|e| e.to_string())?)
}
pub fn json_to_xml(input: &str) -> Result<String, String> {
    bounded(input)?;
    let value: Value = serde_json::from_str(input).map_err(|e| e.to_string())?;
    let mut checked = 0;
    check_json(&value, 0, &mut checked)?;
    let root: XmlElement = serde_json::from_value(value)
        .map_err(|e| format!("Use XML-to-JSON structure {{name,attributes,children}}: {e}"))?;
    let mut out = String::new();
    let mut count = 0;
    fn add(out: &mut String, text: &str) -> Result<(), String> {
        if text.len() > MAX_OUTPUT.saturating_sub(out.len()) {
            return Err("Conversion output exceeds 2 MiB.".into());
        }
        out.push_str(text);
        Ok(())
    }
    fn emit(
        e: &XmlElement,
        out: &mut String,
        depth: usize,
        count: &mut usize,
    ) -> Result<(), String> {
        *count += 1;
        if depth > MAX_DEPTH || *count > MAX_NODES || !valid_name(&e.name) {
            return Err("Invalid or oversized XML element.".into());
        }
        add(out, "<")?;
        add(out, &e.name)?;
        if e.attributes.len() > 256 {
            return Err("Too many XML attributes.".into());
        }
        for (k, v) in &e.attributes {
            if !valid_name(k) || !xml_chars(v) {
                return Err("Invalid XML attribute.".into());
            }
            add(out, " ")?;
            add(out, k)?;
            add(out, "=\"")?;
            let encoded = escape::escape(v)
                .replace('\t', "&#9;")
                .replace('\n', "&#10;")
                .replace('\r', "&#13;");
            add(out, &encoded)?;
            add(out, "\"")?;
        }
        if e.children.is_empty() {
            return add(out, "/>");
        }
        add(out, ">")?;
        for child in &e.children {
            match child {
                XmlChild::Text(s) => {
                    if !xml_chars(s) {
                        return Err("Invalid XML text character.".into());
                    }
                    add(out, &escape::escape(s))?;
                }
                XmlChild::Element(child) => emit(child, out, depth + 1, count)?,
            }
        }
        add(out, "</")?;
        add(out, &e.name)?;
        add(out, ">")
    }
    emit(&root, &mut out, 0, &mut count)?;
    Ok(out)
}
fn cap(s: String) -> Result<String, String> {
    if s.len() > MAX_OUTPUT {
        Err("Conversion output exceeds 2 MiB.".into())
    } else {
        Ok(s)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn yaml_roundtrip() {
        let v = yaml_to_json("name: MooTool\nitems: [1, true, \"中文\"]\n").unwrap();
        let y = json_to_yaml(&v).unwrap();
        assert_eq!(
            serde_json::from_str::<Value>(&yaml_to_json(&y).unwrap()).unwrap(),
            serde_json::from_str::<Value>(&v).unwrap()
        );
        assert!(yaml_to_json("x: &b [1,2]\ny: *b").is_err());
        assert!(yaml_to_json("3: x").is_err());
        assert!(yaml_to_json("x: .inf").is_err());
    }
    #[test]
    fn xml_mixed_roundtrip_and_entities() {
        let xml = "<root a=\"&amp;\">中文<child/>x &lt; y<![CDATA[!]]></root>";
        let j = xml_to_json(xml).unwrap();
        let rebuilt = json_to_xml(&j).unwrap();
        assert_eq!(xml_to_json(&rebuilt).unwrap(), j);
        assert!(
            xml_to_json("<!DOCTYPE a [<!ENTITY x SYSTEM \"file:///private\">]><a>&x;</a>").is_err()
        );
        assert!(xml_to_json("<a>&unknown;</a>").is_err());
        assert!(xml_to_json("<a/><b/>").is_err());
        assert!(xml_to_json("<a><b></a>").is_err());
        assert!(json_to_xml(r#"{"name":"x>bad","attributes":{},"children":[]}"#).is_err());
    }
}
