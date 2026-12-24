---
name: apple-adaptive
description: Design or review Saddle's iPhone, iPhone Duo and iPad layouts in Storybook and React Native. Use for folding, landscape, Split View, asymmetric safe areas, side controls and transitions between one and two panes.
---

# Adaptive Apple layouts for Saddle

Follow [Apple's iPhone Duo guidance](https://developer.apple.com/design/human-interface-guidelines/designing-for-iphone-duo). Reuse Saddle's shared navigation, feed, terminal and controls. Keep the hierarchy and actions consistent with Android. Use the theme for platform styling and keep layout choices driven by measured space.

## Make space useful

- Map a compact width to one destination at a time. In regular width, try showing Spaces beside the selected pane. Keep the terminal usable at the user's font size. In a short window, try on-demand navigation or moving compact controls to an edge to recover output rows.
- Keep pane actions with their pane. Retain the same order as bars move. Prioritize navigation and the primary action, give icons accessible labels and keep wide groups together. Prefer system presentations when available. Avoid adding a second toolbar for controls the system already presents.
- In a book layout, use the actual dividing region as the boundary. In tabletop, consider placing the terminal above the input area. Move only affected elements as a fold becomes active. Let decorative surfaces extend across clear areas, while keeping the cursor, text entry, buttons and dialogs clear of obstructions.
- When narrowing, retain the current destination and offer the standard path back to Spaces. When expanding, reveal the same selection. Never open a pane or acknowledge an unread result merely to fill a new column.

## Measure what each view can use

Use current size classes when available. In React Native, observe `useWindowDimensions()`, measure containers with `onLayout` and read all four edges via `useSafeAreaInsets()`. Allow for either side to carry system controls. Measure floating sheets separately and account only for the overlap with unsafe areas. Calculate swipe distances and terminal columns from the pane's content width.

Use reported reserved regions when available. Treat a division as a boundary and a camera occlusion as a local obstacle. A split-screen app may have no hinge in its window. Avoid guessing a center crease from dimensions, a model name or a hinge angle. Simulate explicit geometry in Storybook and label it as simulated. Keep the width-based fallback functional without native fold data.

## Check continuity

1. Start in a pane with an unsent draft. Fold, rotate and resize with the keyboard visible. Keep the same connection, input mode, selection and draft. After text reflows, reveal the caret using the updated layout.
2. Switch panes and return. Check independent drafts and scroll anchors. Verify dismissal of an open sheet restores focus to its trigger. Test split windows on both sides, larger text, short height and 44 pt iOS touch targets.
3. Compare the same shared Storybook interactions on Android and iOS. Keep proposal controls outside the simulated app. For native changes, check the [divergence budget](../../../GOVERNANCE.md#android-and-ios-divergence).

## Sources and static review

Condensed for Saddle from Navid Mirzaaghazadeh's [iPhone Duo skills](https://github.com/mirzaaghazadeh/iphone-duo-skills/tree/7ea4de48ed1669b029ee3174050867d42b8c39de/skills) ([MIT license](LICENSE)). The [upstream scripts](https://github.com/mirzaaghazadeh/iphone-duo-skills/tree/7ea4de48ed1669b029ee3174050867d42b8c39de/scripts) were reviewed as text only. The validator reads repository files. The documentation watcher downloads pages and writes local state and CI output. The transcript downloader follows playlist URLs without enforcing a destination allowlist and writes files. Upstream workflows can publish packages or change the repository. No upstream scripts or workflows were run or installed.
