use super::*;
use serde_json::{Value, json};
static OWNERS: Mutex<()> = Mutex::new(());

fn value(json: &str) -> Value {
    serde_json::from_str(json).unwrap()
}
fn cached(id: u64) -> bool {
    CACHE.lock().entries.iter().any(|(key, _)| *key == id)
}
fn prepare(owner: &PreparedMarkdown, source: &str, diagrams: bool, revision: u32) -> Value {
    value(&owner.prepare(source.into(), diagrams, revision, "null".into()))
}

#[test]
fn preserves_normalization_image_and_diagram_regression_fixtures() {
    let fixtures: Value =
        serde_json::from_str(include_str!("../../test-fixtures/prepared-markdown.json")).unwrap();
    for (source, expected) in fixtures["normalize"].as_object().unwrap() {
        assert_eq!(
            normalize_markdown(source.clone()),
            expected.as_str().unwrap(),
            "normalization: {source}"
        );
    }
    for (source, expected) in fixtures["images"].as_object().unwrap() {
        assert_eq!(
            value(&markdown_image_targets(source.clone())),
            *expected,
            "images: {source}"
        );
    }
    for (source, expected) in fixtures["diagrams"].as_object().unwrap() {
        let mut actual = value(&split_markdown_diagrams(source.clone()));
        for part in actual.as_array_mut().unwrap() {
            if part["type"] == "markdown" {
                part.as_object_mut().unwrap().remove("source");
            }
        }
        assert_eq!(actual, *expected, "diagram split: {source}");
    }
    for (input, expected) in fixtures["prepared"].as_object().unwrap() {
        let input: (String, bool) = serde_json::from_str(input).unwrap();
        let entry = Entry::new(input.0.clone(), input.1, 1);
        let actual = value(&entry.view());
        assert_eq!(
            actual["parts"], expected["parts"],
            "prepared parts: {}",
            input.0
        );
        assert_eq!(
            actual["imageTargets"], expected["imageTargets"],
            "prepared images: {}",
            input.0
        );
    }
}

#[test]
fn composes_math_image_replacements_and_diagram_boundaries() {
    let _guard = OWNERS.lock();
    let source = "Read \\(two words\\) ![one](./one.png)\n\n```mermaid\ngraph TD;\nA-->B\n```\n\nCurrent words.";
    let owner = PreparedMarkdown::new();
    let view = prepare(&owner, source, true, 1);
    assert_eq!(view["parts"].as_array().unwrap().len(), 3);
    let replacement = json!({"./one.png":"file:///cache/😀/one.png"}).to_string();
    let rewritten = value(&owner.rewrite_images(1, 1, replacement));
    assert!(
        rewritten["parts"][0]["content"]
            .as_str()
            .unwrap()
            .contains("file:///cache/😀/one.png")
    );
    assert_eq!(rewritten["parts"][1], view["parts"][1]);
    assert_eq!(rewritten["parts"][2], view["parts"][2]);
    owner.dispose();
}

#[test]
fn html_entities_reordering_and_removed_structure_carry_explicit_provenance() {
    let source = "<p>same <b>same</b> same &amp; &#x1f600;</p>";
    let entry = Entry::new(source.into(), false, 1);
    let part = &entry.parts[0];
    assert_eq!(part.view.content, "same **same** same & 😀");
    let second = source.find("<b>").unwrap() + 3;
    assert_eq!(part.offset(second, false), Some(7));
    let entity = source.find("&amp;").unwrap();
    assert_eq!(part.offset(entity, false), Some(19));
    assert_eq!(part.offset(entity + 2, false), None);
    let omitted = Entry::new(
        "<p>same</p><script>same</script><p>same</p>".into(),
        false,
        1,
    );
    assert_eq!(omitted.parts[0].view.content, "same\n\nsame");
    assert_eq!(omitted.parts[0].offset(19, false), None);
    // HTML promotes a later header row to the front. The first row must not
    // make the as-yet-unheard header look spoken, even with repeated text.
    let table = "<table><tr><td>same</td></tr><tr><th>same</th></tr></table>";
    let entry = Entry::new(table.into(), false, 1);
    let first_end = table.find("same").unwrap() + 4;
    assert_eq!(entry.parts[0].offset(first_end, true), None);
    assert!(
        entry.parts[0]
            .offset(table.rfind("same").unwrap(), false)
            .is_some()
    );
}

#[test]
fn rejects_stale_source_rewrite_and_async_generations() {
    let _guard = OWNERS.lock();
    let owner = PreparedMarkdown::new();
    prepare(&owner, "Old words", false, 1);
    prepare(&owner, "New \\(words\\)", false, 2);
    assert_eq!(
        owner.prepare("Late old words".into(), false, 1, "null".into()),
        "null"
    );
    assert_eq!(owner.rewrite_images(1, 10, "{}".into()), "null");
    assert_ne!(owner.rewrite_images(2, 2, "{}".into()), "null");
    assert_eq!(owner.rewrite_images(2, 1, "{}".into()), "null");
    owner.dispose();
    assert_eq!(owner.rewrite_images(2, 3, "{}".into()), "null");
    assert_eq!(
        owner.prepare("again".into(), false, 3, "null".into()),
        "null"
    );
}

#[test]
fn streaming_and_turnover_retention_are_bounded_and_cleanup_releases_maps() {
    // Exercise an isolated budget so concurrent native tests cannot affect it.
    let mut cache = Cache::default();
    for revision in 1_u32..500 {
        cache.install(
            1,
            Entry::new(
                format!("stream {}", "word ".repeat((revision % 40) as usize)),
                true,
                revision,
            ),
        );
        assert_eq!(cache.entries.len(), 1);
    }
    for id in 2..MAX_ENTRIES as u64 * 3 {
        cache.install(id, Entry::new("a long response ".repeat(500), true, 1));
        assert!(cache.entries.len() <= MAX_ENTRIES);
        assert!(cache.bytes <= MAX_RETAINED_BYTES);
        assert_eq!(
            cache.bytes,
            cache
                .entries
                .iter()
                .map(|(_, entry)| entry.bytes())
                .sum::<usize>()
        );
    }
    while let Some((id, _)) = cache.entries.front() {
        let id = *id;
        cache.remove(id);
    }
    assert_eq!(cache.bytes, 0);
    let _guard = OWNERS.lock();
    let owner = PreparedMarkdown::new();
    prepare(&owner, "retained", false, 1);
    assert!(cached(owner.id));
    owner.dispose();
    assert!(!cached(owner.id));
}

#[test]
fn uri_edits_do_not_repeat_content_transforms() {
    let _guard = OWNERS.lock();
    let source = "<p>First words</p> ![One](one.png)\n\n```svg\n<svg />\n```\nLast words.";
    let owner = PreparedMarkdown::new();
    metrics::take();
    prepare(&owner, source, true, 1);
    assert_eq!(metrics::take().normalizations, 2);
    owner.rewrite_images(1, 1, json!({"one.png":"file:///one.png"}).to_string());
    assert_eq!(metrics::take(), metrics::Counts::default());
    // Streaming extends only the final part; earlier normalization is reused.
    prepare(&owner, &format!("{source} More words."), true, 2);
    assert_eq!(metrics::take().normalizations, 1);
    // A completed fence changes the affected part split/diagram mode.
    prepare(&owner, source, false, 3);
    assert_eq!(metrics::take().normalizations, 1);
    owner.dispose();
}

#[test]
fn reused_parts_update_global_utf16_starts_after_equal_byte_length_prefix_edits() {
    let _guard = OWNERS.lock();
    let owner = PreparedMarkdown::new();
    let source = "é\n```svg\n<svg />\n```\nword";
    let old = prepare(&owner, source, true, 1);
    let updated = source.replacen('é', "ab", 1);
    let new = prepare(&owner, &updated, true, 2);
    assert_eq!(
        new["parts"][2]["start"].as_u64().unwrap(),
        old["parts"][2]["start"].as_u64().unwrap() + 1
    );
    owner.dispose();
}

#[test]
fn opaque_attributes_and_oversized_content_remain_conservative() {
    let _guard = OWNERS.lock();
    let owner = PreparedMarkdown::new();
    let entry = Entry::new("<a href=\"same\">same</a>".into(), false, 1);
    assert_eq!(entry.parts[0].offset(9, false), None);
    assert_eq!(entry.parts[0].offset(15, false), Some(1));
    let oversized = format!(
        "{} ![Image](large.png)",
        "word ".repeat(MAX_SOURCE_BYTES / 5 + 1)
    );
    let view = prepare(&owner, &oversized, false, 3);
    assert_eq!(view["imageTargets"], json!(["large.png"]));
    assert_eq!(view["parts"][0]["content"], oversized);
    assert!(!cached(owner.id));
    owner.dispose();
}
