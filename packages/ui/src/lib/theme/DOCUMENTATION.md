# Theme definitions and rendering

`definition.ts` parses authored JSON into the complete runtime `Theme`. Built-ins and custom-file responses use this same boundary. Embedded windows receive an already resolved theme. The server checks required authored roles and file limits; the UI validates all supported overrides before rendering. An invalid sibling is skipped, while an invalid response shape leaves the previous custom library intact. Theme values are written into a `<style>` element, so the boundary also guards CSS: a colour must be a hex value, a keyword or a colour function (`rgb()`, `hsl()`, `oklch()`, `color-mix()` and kin), and fonts and transitions may not contain `; { } < > \` or load anything (`url()`, `image-set()`, `@import`). A theme that fails is skipped like any other invalid sibling.

Keep authored definitions separate from runtime colors. Optional values are meaningful defaults, not missing rendering data. `compactTheme` removes semantic defaults; the maintainer script checks resolved-color equality before replacing JSON files. Existing custom files are read without rewriting them.

`syntax.ts` owns syntax inheritance. Chat code, code views and the editor are highlighted by `@pierre/highlights`; `@pierre/diffs` uses Highlights too and Shiki where WebAssembly lacks SIMD, so every palette is built in two formats from the same resolved roles: TextMate rules in `buildSyntaxTokenRules`, and Zed token styles in `lib/shiki/zedThemeFromAppTheme.ts`, whose table maps each Highlights token name to a syntax role. Files, diffs and CodeMirror get concrete colors; chat code gets the CSS-variable form of each, so switching palettes does not require tokenizing code again. Highlights accepts only hex colors, so the Zed builder converts `rgb()` itself and other color functions through a canvas where a document exists. Changes to inheritance must preserve explicit overrides and pass compact round-trip tests.

Files, diffs and the editor highlight under a theme's render name
(`getThemeRenderName` in `lib/shiki/appThemeRegistry.ts`): its ID plus a digest
of its colours, also the name inside the TextMate and Zed theme objects. A custom
theme edited on disk keeps its ID, and @pierre/diffs ignores a second
registration of a name while the diff and highlighter worker caches key on it,
so rendering under the bare ID would keep the first version until a restart.
Pass the render name wherever a theme name reaches Pierre or the workers.

CodeMirror, Shiki/Pierre and chat/tool output use the authored
`syntax.base.background` directly, exposed as `--syntax-background` in CSS.
There is no global opacity or canvas-mixing adjustment. Built-in palettes keep
that background close to the canvas, using Pialo Light's quiet separation
as a reference. Their background-to-background contrast stays at or below 1.10;
this is a surface distinction budget, not a text contrast target. Custom themes
retain their exact authored background. Bodies and gutters use the same fill.

`color.ts` owns alpha composition and readable text selection. A solid status foreground is not the text for a tinted alert. `readableColors.ts` computes the palette used by `cssGenerator.ts` and the theme schematic, including the corrected selection foreground. Color calculations run when the theme changes, not on each button render or session update.

`cssGenerator.ts` emits `--chart-1..5` and `--chart-muted` per active theme instead of relying on static fallbacks in `design-system.css`. Pialo defaults stay in a warm terracotta, slate-teal, and muted stone ramp (`--chart-muted` is a soft pale-terracotta base in light mode and deep warm-brown in dark mode for large-area fills like cache reads so the chart does not shout); other built-in and custom themes derive the same slots from their primary, syntax type, muted foreground, info, and keyword roles.

For authoring and supported fields, see `docs/CUSTOM_THEMES.md`. Surface semantics belong to `.agents/skills/theme-system/references/tokens-and-examples.md`.

Elevated surfaces scope `--foreground` to `surface.elevatedForeground`, so neutral
children do not accidentally paint canvas text inside a popup. Opaque canvas
and secondary surfaces reset that context; code establishes its own syntax text.
Palette files are not retuned to conceal incorrect role usage.

Default Pialo palettes (`pialo-light` and `pialo-dark`) pair Vitesse syntax
colors with terracotta accents (`#b35017` light, `#da7c47` dark; `pr.blocked`
matches primary) over warm paper and deep warm-ink surfaces:
in light mode, canvas sits brightest (`#fdfcfa`), sidebar sits quieter
(`#f7f6f4`), and elevated fields/cards step darker (`#f3f2f0`), while the light
composer takes the canvas fill with canvas foreground; in dark mode, sidebar
sits darkest (`#0e0c0b`), canvas sits in the middle (`#120f0e`), subtle fills
take `#171616`, and elevated surfaces lift to `#1b1918`. Docked panels share
the canvas fill (returned directly by `hooks/usePageColors.ts`). User-message
cards carry a primary-hue tint (`#f3e9e3` light, `#2d1c12` dark). The workspace
shell paints one flat tint (`4%` foreground over canvas in light,
`surface.muted` in dark), and built-in themes (`data-builtin-theme` on root)
tint selected sidebar session rows and active session tabs with `7%` light or
`13%` dark foreground over the shell. When desktop native window transparency
is active (`tr-glass-workspace` on root), the shell lowers its tint opacity
(`90%` light, `50%` macOS dark, `68%` Windows Acrylic dark) while keeping the
inset workspace pane opaque. The docked left sidebar container stays
transparent so it lets `.tr-workspace` show through in both modes;
`--sidebar` stays set to `--tr-shell-base` so sticky zone headers, the peek
sidebar, drag previews, and scroll fade bands remain opaque instead of letting
scrolled rows show through. Legacy preset palettes continue to work through
the same token contract.
Body and secondary text retain the palette's neutral cast with distinct
contrast levels. Body text sits at about 15.4:1 on the canvas in dark palettes
and 13:1 in light ones, the level T3 Code's default chat text reaches (its
text at 90% over the canvas); OKLab lightness alone moves to reach it, so the
hue holds. A palette already above the target keeps its text. Bold text uses
the body color and keeps its emphasis through weight alone, so built-ins author
no `markdown.bold`.
An earlier band capped dark body text at 13.6:1 and light near 9:1, with bold a
step brighter, against after-images on near-black canvases; beside T3 Code it
read dim and the light themes read grey, so the maintainer chose T3 Code's level.
These authored choices apply to built-ins, not to existing custom theme files.
Every built-in text role stays at 4.5:1 or more: body and secondary text on
the canvas, sidebar and elevated surfaces, and markdown links, link hover and
quote text on the canvas. `definition.test.ts` checks each palette. A colour
under the floor moves toward black or white until it reaches 4.6:1, the import
adapter's own floor, so it keeps its hue. Components draw these roles at full
strength; a quieter step mixes toward the secondary text instead of fading it.
Dark built-ins hold secondary text at about 4.75:1 on their weakest surface
(the elevated one), about 5.4 on the sidebar: in dark palettes mid greys sit
close together, and a brighter secondary colour merges with resting titles
and lifts every footer and caption.

Built-in border strength uses Pialo's matching light/dark palette as the
reference. Compare alpha-composited contrast on canvas, sidebar and elevated
surfaces separately for ordinary borders, hover borders, tool outlines and
dividers. Only soften roles exceeding the reference's strongest contrast across
those surfaces; retain quieter authored borders and their hue. Markdown rules
and quote borders use the divider reference. Focus and status borders keep their
own emphasis.

The VS Code adapter maps the main canvas from chat/editor, secondary layout from
sidebar/panel, and the shared elevated role from an editor-widget, dropdown or
input pair in that order. Pialo currently has one elevated role for fields
and floating UI, so it cannot retain different VS Code input and popup fills at
the same time. Always keep the foreground paired with the chosen source.
Selection prefers the authored list pair, then menu and editor pairs, but skips
a candidate that becomes indistinguishable from a shared canvas, sidebar or
elevated surface when another authored pair remains visible. Keep the matching
foreground. The shared adaptation pass then makes an indistinct selection visible
on the final surfaces. Pressed controls use toolbar-active, never list-selection. Input backgrounds are not hover
states, chat bubbles are not sidebars, and diagnostic colors are not search highlights.

A transparent input/widget border does not disable the app's generic borders;
use the next painted border role from the source palette. Transparent editor
diagnostic fills likewise fall back to status tints, because an editor underline
and an app alert have different background needs. Focus rings retain the authored
focus color and alpha rather than replacing its opacity with a fixed percentage.

`vscode/adapt.ts` applies the shared UI policy once, at the end of
`buildVSCodeThemeFromPalette`. File imports use it. The adapter also owns
missing-role fallbacks. High-contrast light and dark source palettes retain
their authored contrasts. Existing saved custom files are not rewritten.

Ordinary palettes retain their canvas and hue, but sidebar and elevated layers
follow the built-in hierarchy. Surface contrast stays within 1.04–1.10 where
the canvas permits it; a black canvas keeps a black sidebar. Body text is softened
to a canvas contrast ceiling of 15.4 in dark and 13 in light, with a readability
floor of 7 across shared surfaces when possible. Secondary text targets 4.6–6
in light palettes and 4.6–5.2 in dark ones.
Readability takes precedence over ceilings. Bubble text is checked after adding
the primary tint. Bold uses the body text color. Code backgrounds keep their
source lightness but take the canvas hue, so a neutral code fill does not sit as a
cold slab inside a warm theme, and stay within 1.10 of the canvas; syntax token and
diff colors retain their source values.

Borders use the matching Pialo role's contrast on each corresponding
surface as a baseline, including explicit tool and quote borders. Each cap allows
20% of the gap toward the role's strongest reference contrast to retain a little
more definition. The sidebar's
stronger edge is not the budget for an elevated control. Quieter authored borders remain intact. Hover
and pressed fills have their own quiet caps. Selection retains its hue with a
quiet fill capped at 1.50 on elevated surfaces, and derives readable labels from
body text rather than a harsh source selection foreground. High contrast keeps
the authored selection pair. Focus retains its source color unless effectively invisible.

An unusable button fill falls back to a visible authored link, badge or highlight
accent. Status shades may retain the source color only within the semantic hue
family: info blue or cyan, success green or olive, error red or pink-red, warning
amber or orange. PR blocked is orange,
merged purple and draft secondary text. Status fills and borders follow the final
status shade. A blue primary may share the info hue; hue rotation no longer moves
info into another semantic family.

`vscode/import.ts` owns file conversion for Settings and the maintainer CLI.
It accepts bounded JSON/JSONC with literal VS Code colors. Missing neutral roles
derive from the imported canvas, while the adapter owns UI role precedence.
General semantic selectors override general TextMate rules unless semantic
highlighting is disabled. Language-specific selectors do not become global colors.
Missing code categories inherit code text, not the default Pialo syntax.
`include` and external token files fail explicitly instead of guessing missing data.

The provider persists imports through `POST /api/config/themes` before adding them
to its runtime-scoped library. A successful save invalidates older reloads. Runtime
switches reject late application, and newer theme choices/imports win over an
upload in flight. The server assigns content-based IDs and atomically publishes
new files without overwrite; identical retries reuse the file.

`vscode/catalog.ts` parses server catalog/package responses and runs resolved
package sources through the same converter. Manifest labels remain authoritative;
standalone file import humanizes lowercase slug names. The dialog keeps at most
24 search results and 40 variants, debounces searches, aborts obsolete reads, and
discards the dialog on runtime changes. Batch saves are sequential, retain each
successful theme after a sibling failure, and leave the active selection alone.
Completion has a success toast and full-opacity checked rows;
partial failures remain explicit and successful variants stay installed.

All server-loaded custom themes, including manually added JSON files, expose
deletion in the existing picker. `customThemeIds` records that source independently
of ID spelling or tags. The provider commits a
successful DELETE before removing the item, invalidates older reloads, and resets
only a selected deleted ID to its built-in mode default. Runtime generations
prevent old mutations applying even after switching away and back.

`RuntimeAPIs.themeFiles` is an optional local native picker. The web adapter exposes
it only to trusted desktop pages; other browser surfaces use file inputs.

On mobile, theme import uses `MobileOverlayPanel`, with actions in its footer and
the catalog body in its single shared scroller. The panel owns keyboard insets and
safe-area sizing; avoid nested viewport-height lists inside it. Search, variant
selection and pending imports stay in the same controller across layout changes.
Theme pickers use the shared Select's safe-area-aware collision padding so long
lists can scroll without reaching under the native status bar or home indicator.

The desktop import dialog explicitly renders its backdrop when nested inside Settings.
Base UI omits nested backdrops by default, so a click on the parent's backdrop
does not dismiss the child modal. Keep dismissal with the dialog primitive.

Agent identity colors are allocated by `lib/agentColors.ts` from the resolved
theme and full visible agent roster. Build retains `status.success`; the other
agents use distinct syntax colors, excluding near-duplicates of Build's color.
Primary/all-mode agents allocate before subagents. Sorting by name makes results
independent of server ordering or picker search. Reuse starts only after the
available distinct colors are exhausted; unknown historical names have a stable
syntax fallback without extending the roster.

`hooks/useAgentColors.ts` shares one resolver per immutable theme/agent-array pair
across composer menus, mobile controls and message footers. Weak keys release
obsolete snapshots. A theme or roster replacement recomputes assignments; ordinary
message renders and unrelated config changes reuse them. CSS classes and inline
labels resolve the same existing theme variables, with no separate agent palette.

## Invariants

- Semantic compaction removes only role defaults and resolves dependent roles without each override; coincidentally equal unrelated colors remain authored values.
- Color separation measures alpha-composited perceptual hue and chroma because brightness alone cannot distinguish semantic status hues. Unmeasurable legacy CSS colors remain valid authored CSS.
- Streaming code line heights stay on the pixel grid so incremental content growth cannot accumulate fractional remainders.
- Imported font-style editions collapse to the first equivalent palette because the importer drops font style; duplicate italic or bold editions add no usable theme. Empty or unreadable VS Code colors count as unset, and language-specific TextMate rules cannot recolor every language.
