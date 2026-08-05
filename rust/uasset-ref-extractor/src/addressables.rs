use std::collections::HashSet;
use std::sync::LazyLock;

use regex::Regex;
use serde::{Deserialize, Serialize};

const ADDRESSABLE_GROUP_SCRIPT_GUID: &str = "bbb281ee3bf0b054c82ac2347e9e782c";

static GROUP_MARKER: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^(\s*)m_SerializeEntries:\s*(?:\[\])?\s*$").unwrap());
static YAML_DOCUMENT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^---(?:\s|$)").unwrap());
static SCRIPT_GUID: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^\s*m_Script:\s*\{[^}]*\bguid:\s*([0-9a-fA-F]{32})\b[^}]*\}\s*$").unwrap()
});
static GROUP_NAME: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^m_Name:\s*(.*?)\s*$").unwrap());
static GROUP_GUID: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^m_GUID:\s*([0-9a-fA-F]{32})\s*$").unwrap());
static ENTRY_GUID: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^-\s*m_GUID:\s*([0-9a-fA-F]{32})\s*$").unwrap());
static ADDRESS: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^\s*m_Address:\s*(.*?)\s*$").unwrap());
static READ_ONLY: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^\s*m_ReadOnly:\s*([01])\s*$").unwrap());
static LABELS: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^\s*m_(?:Serialized)?Labels:\s*(?:\[\])?\s*$").unwrap());
static LABEL: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^\s*-\s*(.*?)\s*$").unwrap());
static ENTRY_FIELD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^\s*m_[A-Za-z]").unwrap());
static SIBLING_FIELD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[^\s-][^:]*:\s*").unwrap());

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AddressableGroupEntry {
    pub guid: String,
    pub address: String,
    pub read_only: bool,
    pub labels: Vec<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AddressableGroup {
    pub group_guid: String,
    pub asset_guid: String,
    pub name: String,
    pub path: String,
    pub entries: Vec<AddressableGroupEntry>,
}

pub fn extract_addressable_group(
    content: &str,
    asset_guid: &str,
    path: &str,
) -> Result<Option<AddressableGroup>, String> {
    if !path.to_ascii_lowercase().ends_with(".asset") {
        return Ok(None);
    }

    let lines = content
        .split('\n')
        .map(|line| line.strip_suffix('\r').unwrap_or(line))
        .collect::<Vec<_>>();
    let Some((marker_index, document_start, document_end)) = find_document(&lines) else {
        return Ok(None);
    };
    let group_indent = GROUP_MARKER
        .captures(lines[marker_index])
        .and_then(|captures| captures.get(1))
        .map(|value| value.as_str())
        .unwrap_or("");

    let mut name = None;
    let mut group_guid = None;
    for line in &lines[document_start..marker_index] {
        let Some(field) = at_indent(line, group_indent) else {
            continue;
        };
        if let Some(value) = GROUP_NAME
            .captures(field)
            .and_then(|captures| captures.get(1))
        {
            name = Some(value.as_str().to_string());
        }
        if let Some(value) = GROUP_GUID
            .captures(field)
            .and_then(|captures| captures.get(1))
        {
            group_guid = Some(value.as_str().to_ascii_lowercase());
        }
    }

    let (Some(name), Some(group_guid)) = (name, group_guid) else {
        return Err(format!(
            "could not parse Addressables group {path}: missing group name or GUID"
        ));
    };

    Ok(Some(AddressableGroup {
        group_guid,
        asset_guid: asset_guid.to_string(),
        name,
        path: path.to_string(),
        entries: parse_entries(&lines, marker_index + 1, group_indent, document_end),
    }))
}

fn find_document(lines: &[&str]) -> Option<(usize, usize, usize)> {
    for marker_index in 0..lines.len() {
        if !GROUP_MARKER.is_match(lines[marker_index]) {
            continue;
        }
        let document_start = (0..marker_index)
            .rev()
            .find(|index| YAML_DOCUMENT.is_match(lines[*index]))
            .unwrap_or(0);
        let document_end = (marker_index + 1..lines.len())
            .find(|index| YAML_DOCUMENT.is_match(lines[*index]))
            .unwrap_or(lines.len());
        let has_group_script = lines[document_start..document_end].iter().any(|line| {
            SCRIPT_GUID
                .captures(line)
                .and_then(|captures| captures.get(1))
                .is_some_and(|value| {
                    value
                        .as_str()
                        .eq_ignore_ascii_case(ADDRESSABLE_GROUP_SCRIPT_GUID)
                })
        });
        if has_group_script {
            return Some((marker_index, document_start, document_end));
        }
    }
    None
}

fn at_indent<'a>(line: &'a str, indent: &str) -> Option<&'a str> {
    let remainder = line.strip_prefix(indent)?;
    if remainder.chars().next().is_some_and(char::is_whitespace) {
        None
    } else {
        Some(remainder)
    }
}

fn parse_entries(
    lines: &[&str],
    start_index: usize,
    group_indent: &str,
    document_end: usize,
) -> Vec<AddressableGroupEntry> {
    let end_index = (start_index..document_end)
        .find(|index| {
            at_indent(lines[*index], group_indent)
                .is_some_and(|field| SIBLING_FIELD.is_match(field))
        })
        .unwrap_or(document_end);
    let mut entries = Vec::new();

    for index in start_index..end_index {
        let Some(entry_line) = at_indent(lines[index], group_indent) else {
            continue;
        };
        let Some(guid) = ENTRY_GUID
            .captures(entry_line)
            .and_then(|captures| captures.get(1))
        else {
            continue;
        };
        let mut entry = AddressableGroupEntry {
            guid: guid.as_str().to_ascii_lowercase(),
            address: String::new(),
            read_only: false,
            labels: Vec::new(),
        };
        let mut seen_labels = HashSet::new();
        let mut reading_labels = false;

        for next_line in lines.iter().take(end_index).skip(index + 1) {
            if at_indent(next_line, group_indent).is_some_and(|field| ENTRY_GUID.is_match(field)) {
                break;
            }
            if let Some(value) = ADDRESS
                .captures(next_line)
                .and_then(|captures| captures.get(1))
            {
                entry.address = value.as_str().to_string();
                reading_labels = false;
                continue;
            }
            if let Some(value) = READ_ONLY
                .captures(next_line)
                .and_then(|captures| captures.get(1))
            {
                entry.read_only = value.as_str() == "1";
                reading_labels = false;
                continue;
            }
            if LABELS.is_match(next_line) {
                reading_labels = !next_line.trim_end().ends_with("[]");
                continue;
            }
            if reading_labels {
                if let Some(value) = LABEL
                    .captures(next_line)
                    .and_then(|captures| captures.get(1))
                {
                    let label = value.as_str().to_string();
                    if seen_labels.insert(label.clone()) {
                        entry.labels.push(label);
                    }
                } else if ENTRY_FIELD.is_match(next_line) {
                    reading_labels = false;
                }
            }
        }
        entries.push(entry);
    }
    entries
}

#[cfg(test)]
mod tests {
    use super::extract_addressable_group;

    const PATH: &str = "Assets/AddressableAssetsData/AssetGroups/UI.asset";
    const SCRIPT: &str =
        "  m_Script: {fileID: 11500000, guid: bbb281ee3bf0b054c82ac2347e9e782c, type: 3}";

    #[test]
    fn extracts_group_entries_and_labels() {
        let yaml = format!(
            "%YAML 1.1\nMonoBehaviour:\n{SCRIPT}\n  m_Name: UI Remote\n  m_GUID: {}\n  m_SerializeEntries:\n  - m_GUID: {}\n    m_Address: ui/profile\n    m_ReadOnly: 1\n    m_Labels:\n    - remote\n    - remote\n",
            "a".repeat(32),
            "b".repeat(32),
        );
        let group = extract_addressable_group(&yaml, &"f".repeat(32), PATH)
            .unwrap()
            .unwrap();
        assert_eq!(group.name, "UI Remote");
        assert_eq!(group.group_guid, "a".repeat(32));
        assert_eq!(group.entries[0].address, "ui/profile");
        assert!(group.entries[0].read_only);
        assert_eq!(group.entries[0].labels, vec!["remote"]);
    }

    #[test]
    fn ignores_non_group_documents() {
        assert!(
            extract_addressable_group("%YAML 1.1\nMaterial:\n", "f", PATH)
                .unwrap()
                .is_none()
        );
        assert!(extract_addressable_group(SCRIPT, "f", "Assets/Group.unity")
            .unwrap()
            .is_none());
    }

    #[test]
    fn reports_missing_identity() {
        let error =
            extract_addressable_group(&format!("{SCRIPT}\nm_SerializeEntries: []\n"), "f", PATH)
                .unwrap_err();
        assert!(error.contains("UI.asset"));
        assert!(error.contains("missing group name or GUID"));
    }

    #[test]
    fn requires_the_addressable_group_script_in_the_same_document() {
        let yaml = format!(
            "%YAML 1.1\n--- !u!114 &1\nMonoBehaviour:\n{SCRIPT}\n  m_Name: Real\n--- !u!114 &2\nMonoBehaviour:\n  m_Script: {{fileID: 1, guid: {}, type: 3}}\n  m_Name: Lookalike\n  m_GUID: {}\n  m_SerializeEntries: []\n",
            "1".repeat(32),
            "a".repeat(32),
        );
        assert!(extract_addressable_group(&yaml, "f", PATH)
            .unwrap()
            .is_none());
    }

    #[test]
    fn supports_serialized_labels_and_empty_groups() {
        let labeled = format!(
            "MonoBehaviour:\n{SCRIPT}\n  m_Name: Labeled\n  m_GUID: {}\n  m_SerializeEntries:\n  - m_GUID: {}\n    m_Address: labeled\n    m_SerializedLabels:\n    - preload\n",
            "a".repeat(32),
            "b".repeat(32),
        );
        let group = extract_addressable_group(&labeled, "f", PATH)
            .unwrap()
            .unwrap();
        assert_eq!(group.entries[0].labels, vec!["preload"]);

        let empty = format!(
            "MonoBehaviour:\n{SCRIPT}\n  m_Name: Empty\n  m_GUID: {}\n  m_SerializeEntries: []\n",
            "a".repeat(32),
        );
        assert!(extract_addressable_group(&empty, "f", PATH)
            .unwrap()
            .unwrap()
            .entries
            .is_empty());
    }

    #[test]
    fn bounds_entries_at_the_next_sibling_field() {
        let yaml = format!(
            "MonoBehaviour:\n{SCRIPT}\n  m_Name: Bounded\n  m_GUID: {}\n  m_SerializeEntries:\n  - m_GUID: {}\n    m_Address: expected\n  m_OtherEntries:\n  - m_GUID: {}\n    m_Address: excluded\n",
            "a".repeat(32),
            "b".repeat(32),
            "c".repeat(32),
        );
        let group = extract_addressable_group(&yaml, "f", PATH)
            .unwrap()
            .unwrap();
        assert_eq!(group.entries.len(), 1);
        assert_eq!(group.entries[0].address, "expected");
    }

    #[test]
    fn reads_identity_at_the_entries_indentation() {
        let yaml = format!(
            "MonoBehaviour:\n{SCRIPT}\n  m_Name: Top Level\n  m_GUID: {}\n  m_Nested:\n    m_Name: Nested\n    m_GUID: {}\n  m_SerializeEntries: []\n",
            "a".repeat(32),
            "b".repeat(32),
        );
        let group = extract_addressable_group(&yaml, "f", PATH)
            .unwrap()
            .unwrap();
        assert_eq!(group.name, "Top Level");
        assert_eq!(group.group_guid, "a".repeat(32));
    }
}
