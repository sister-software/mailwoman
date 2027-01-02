// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

use std::collections::BTreeSet;
use std::str::FromStr;

use mailwoman_parse::spans::ComponentTag;
use serde_json::Value;

#[test]
fn component_tags_and_admin_hierarchy_match_label_schema() {
    let raw = include_str!("../../../data/label-schema.v1.json");
    let schema: Value = serde_json::from_str(raw).expect("valid label-schema.v1.json");

    let stage3_tags: BTreeSet<&str> = schema["label_sets"]["stage3"]["tags"]
        .as_array()
        .expect("stage3.tags array")
        .iter()
        .map(|v| v.as_str().expect("tag string"))
        .collect();

    for tag in stage3_tags {
        assert!(
            ComponentTag::from_str(tag).is_ok(),
            "stage3 tag `{tag}` missing from ComponentTag"
        );
    }

    let expected_admin = [
        "country",
        "region",
        "subregion",
        "prefecture",
        "district",
        "municipality",
        "locality",
        "dependent_locality",
        "postcode",
        "block",
        "sub_block",
        "locality_unit",
    ];
    for name in expected_admin {
        let tag = ComponentTag::from_str(name).expect("valid admin tag");
        assert!(
            tag.is_admin_hierarchy(),
            "{name} should be an admin hierarchy rung"
        );
    }
}
