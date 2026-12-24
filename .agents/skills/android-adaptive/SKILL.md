---
name: android-adaptive
description: Design or review Saddle's Android foldable, landscape and resizable layouts in Storybook and React Native. Use for deciding when Spaces, a terminal and its input can share a window, maintaining state and respecting hinges.
---

# Adaptive Android layouts for Saddle

Use the shared Saddle components and theme. Base a proposal on an existing user journey and identify the action made easier by extra space. Leave experiments in Storybook until the user approves implementation.

## Choose a layout from usable space

- Measure the live window and each pane, including safe areas and keyboard overlap. In React Native, use `useWindowDimensions()` for changes and `onLayout` for the actual container. Apply each inset once.
- Use [Android window classes](https://developer.android.com/develop/adaptive-apps/guides/use-window-size-classes) for test coverage. Below 600 dp wide, show one destination. Between 600 and 840 dp, start with a full-width workspace and make Spaces available on demand. From 840 dp, try a persistent list and detail. Under 480 dp tall, prioritize the current task even in a wide window.
- Check that real pane names, status, terminal columns and useful output rows fit at the selected font scale. Allow a split where the content fits, with a way to reclaim terminal width. Avoid filling space with additional status panels or duplicating navigation.
- Distinguish a flat, continuous display from a [separating fold](https://developer.android.com/develop/adaptive-apps/guides/foldables/make-your-app-fold-aware). Take bounds and orientation from a window feature or an explicit Storybook fixture. Convert window pixels to local logical units. Without those data use ordinary responsive sizing. A wide aspect ratio alone says nothing about a hinge.
- For a vertical division, align Spaces and the terminal to the two actual regions. Reserve the occluded area and keep dialogs, text and targets clear of it. If one side is too small, keep the main task in a usable region and provide on-demand access to navigation.
- In tabletop posture, try output above the fold with the existing input mode and controls below it. Test with the keyboard both up and down. If it occupies the lower region, keep the focused field and Send visible in an unobscured region.

## Exercise the transition

1. Select a pane, scroll the feed, type a draft, resize, then return to the original width. Preserve the selected host and pane, connection, independent scroll positions, input mode, focus, caret and per-pane draft. Keep session state above layout changes.
2. Tap another pane and return. Highlight the actual selection, avoid automatic selection on unfold and ensure only the focused terminal receives input. Back dismisses an open overlay before leaving the workspace. Keep an accessible alternative to gestures.
3. Check both platforms on the same fixtures, including a short landscape viewport, large text and an off-center hinge. Verify the app's 48 dp Android touch targets, pane-local scrolling and visible cursor. Reuse [feed measurements](../../../apps/saddle/src/lib/listStyles.ts) and keep platform differences in tokens or geometry inputs under the [divergence policy](../../../GOVERNANCE.md#android-and-ios-divergence).

## Sources and static review

Rewritten for Saddle from Google LLC's [Compose adaptive skill](https://github.com/android/skills/tree/8e780adf75c24cefcd8d0f239c4b9cd0a4227724/jetpack-compose/adaptive) ([Apache 2.0](LICENSE.android)) and Serhii Vecherenko's [Poracode Android foldable guidance](https://github.com/Porabuild/Poracode/blob/45b87123d03ac0170323f57d80ef4f0f847a8df6/.agents/skills/android-foldable-design/SKILL.md) ([Apache 2.0](LICENSE.poracode)). Both skill directories contained Markdown only. No upstream code ran. This adaptation omits framework migrations, app-specific dependencies and sample code.
