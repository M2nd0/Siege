# SIEGE – UI style ("Oak & Engraving")

Source of truth for every screen and component in `apps/client/src/ui`. Concept: `docs/ui-concepts/style-5.html`.
Mood: dusk, forest, fog, torchlight. Dark oak and worn brass, light parchment inserts, flat engraved glyph icons. Serious, not glossy.
Tokens live in `apps/client/src/ui/styles/tokens.css` (CSS custom properties). **Never hard-code a colour, font or spacing value outside tokens.**

## 1. Palette

| Token                   | Hex                   | Use                                       |
| ----------------------- | --------------------- | ----------------------------------------- |
| `--c-page`              | `#0b110f`             | page background behind the 3D canvas      |
| `--c-oak-900`           | `#130b06`             | outlines, deepest shadow                  |
| `--c-oak-800`           | `#24160d`             | panel gradient bottom                     |
| `--c-oak-700`           | `#41291a`             | panel gradient top                        |
| `--c-oak-500`           | `#5c4220`             | inner bevel line                          |
| `--c-brass-700`         | `#7a4a12`             | pressed / active border on parchment      |
| `--c-brass-500`         | `#9a763a`             | frame line                                |
| `--c-brass-300`         | `#d9b66a`             | icons on oak, headings accent             |
| `--c-brass-100`         | `#f0dca0`             | numbers, titles on oak                    |
| `--c-parch-300`         | `#cdb98c`             | parchment top (buttons, wells)            |
| `--c-parch-500`         | `#a98f60`             | parchment bottom                          |
| `--c-parch-700`         | `#a58b5e`             | parchment section base                    |
| `--c-ink`               | `#2a1b0c`             | text and icons on parchment               |
| `--c-ink-2`             | `#4a2c10`             | headings on parchment                     |
| `--c-text`              | `#e6d9b8`             | body text on oak                          |
| `--c-text-dim`          | `#b9a574`             | labels on oak                             |
| `--c-def` / `--c-def-2` | `#35639c` / `#1f3f6a` | defender side (blue)                      |
| `--c-att` / `--c-att-2` | `#a04632` / `#6a2418` | attacker side (red)                       |
| `--c-ember`             | `#e0a24a`             | core bar, cooldown arc, primary highlight |
| `--c-active`            | `#f2dc9c` → `#d6b45f` | selected tile on parchment                |
| `--c-good`              | `#8ef0a4`             | success text                              |
| `--c-bad`               | `#e0755f`             | danger, unaffordable cost, errors         |
| `--c-well`              | `#0c0805`             | bar track, inputs                         |

Side colours: blue = defender, red = attacker, everywhere (roles, minimap, wave bars). Never reuse them for other meanings.

## 2. Fonts

| Role                                                                                                                                                                                                                  | Family                         | Source                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ | -------------------------------------------- |
| Headings, labels, numbers, buttons                                                                                                                                                                                    | **Cinzel** 500/600/700         | `@fontsource/cinzel` (bundled, SIL OFL)      |
| Body, tooltips, descriptions                                                                                                                                                                                          | **EB Garamond** 400/500/italic | `@fontsource/eb-garamond` (bundled, SIL OFL) |
| Fallback: `Georgia, serif`. No Inter, Roboto, system-ui. Sizes: `--fs-xs 11px`, `--fs-sm 13px`, `--fs-md 15px`, `--fs-lg 20px`, `--fs-xl 26px`, `--fs-title 96px`. Labels are uppercase with `letter-spacing: .14em`. |

## 3. Spacing scale

`--sp-1 4px · --sp-2 8px · --sp-3 12px · --sp-4 16px · --sp-5 24px · --sp-6 32px`. Only these. Radii: `--r-sm 3px` (buttons, wells), `--r-md 4px` (panels), `50%` (send ring, round badges). No radius above 4px on rectangles.

## 4. Materials

- **Oak panel**: `linear-gradient(--c-oak-700, --c-oak-800)` + noise texture (`--tex-wood`, multiply) + frame: `inset 0 0 0 2px brass-500, inset 0 0 0 4px oak-900, inset 0 0 0 5px oak-500`, outer `0 6px 16px #000b`, border `2px solid oak-900`.
- **Parchment well**: `linear-gradient(parch-300, parch-500)` + `--tex-parch` multiply, border `1px solid oak-900`, inner shadow. Text uses `--c-ink`.
- **Bar**: track `--c-well`, 1px black border, 1px brass outer ring; fill is a vertical gradient. Core bar = ember, health = red, cooldown/progress = ember.

## 5. Components

**Panel** (`.ui-panel`): oak material, `--r-md`, padding `--sp-3`. Command panel (`.hud-cmdpanel`) is bottom, right of the minimap, at most 620 px wide: a row of category tabs (`.hud-tabs`, uppercase Cinzel, active tab = `.active`) above parchment wells (tab content, and for the attacker the wave box).
**Button** (`.ui-btn`): parchment gradient, 1px `oak-900` border, `--r-sm`, Cinzel `--fs-sm`, ink text. States: hover brighter (+8 % lightness), `.active` = `--c-active` fill + 2px brass-700 inset, `:disabled` 40 % opacity, `.poor` cost in `--c-bad`, `.primary` = red-oak gradient (`#a8381f→#5c170b`) with brass frame and parchment text, `.danger` = att-2. Min hit area 32 px. Buttons never take focus.
**Tile button** (build / unit): 80×76 (long names hyphenate inside the tile), icon 38 px on top, name `--fs-xs`, cost below in Cinzel bold.
**Tooltip** (`.hud-tooltip`): oak material, `--fs-sm` EB Garamond, max-width 280 px, padding `--sp-2 --sp-3`, appears after 300 ms, never covers the control it describes.
**Bars** (top bar / hero): top bar is a full-width oak strip, bottom corners rounded 26 px, height 54 px: gold · core bar · phase timer · score · round · role badge. Role badge: def = blue gradient, att = red gradient.
**Modal** (`.ui-modal`): oak panel centred, backdrop `rgba(0,0,0,.55)`, title Cinzel `--fs-lg`, content on parchment wells, one `.primary` action.
**Icons**: flat 24×24 glyph silhouettes, closed paths, `fill: currentColor`, roughened edge (SVG filter `#sg-rough`, scale 1.6). **No circular medallions, no gradients inside icons, no emoji, no raster images.** Colour: `--c-ink` on parchment, `--c-brass-300` on oak. Sizes 16 / 24 / 38 px. One sprite (`ui/Icon.tsx`); a new icon is a new closed-path glyph there, same stroke-free construction.

## 6. HUD rules

- Commander HUD: panels are opaque oak (readability over the 3D scene). Minimap bottom-left, command panel bottom, selection panel bottom-right, top bar top. Nothing in the centre third of the screen except announcements (top, under the bar) and toasts (above the command panel).
- **Hero HUD is minimal and transparent**: no panel frames. Only: thin core bar + timer + gold (top, text on transparent), crosshair, health bar bottom-left, ability slots bottom-centre (round dark discs with a brass ring are the only frames allowed), alert text under the top row, kill feed top-right. Backgrounds ≤ 55 % opacity or none; text always has a dark shadow.
- Announcement colour: neutral = brass-100, good = `--c-good`, bad = `--c-bad`. A warning appears at most once per event.
- Anything clickable has pointer-events; the HUD root has none.
- Numbers (gold, hp, timers) use Cinzel with lining numerals, never animate faster than 200 ms.

## 7. CSS rules

- Files: `ui/styles/tokens.css`, `kit.css` (shared `ui-*`), then `app.css`, `hud.css`, `hero.css`, `menu.css` (menu, lobby, profile, unlocks, settings, tutorial). `src/styles.css` only imports them.
- Class names are prefixed by screen: `hud-`, `hero-`, `menu-`, `profile-`, `unlocks-`, `set-`, `tut-`, `app-`. Shared kit: `ui-`. Modifiers (`active`, `poor`, `good`, `bad`, `primary`, `danger`, `me`, `locked`) are only styled compound (`.ui-btn.active`), never alone.
- No unprefixed generic names (`.row`, `.label`, `.panel`, `.btn`, `.tile`, `.menu`…) and no bare element selectors except `select`/`input` scoped to a screen class.

## 8. Do / Don't

Do: dark oak + brass frames, parchment wells, flat engraved icons, uppercase Cinzel labels, tokens for everything, red/blue only for sides, readable 13 px+ body text, texture via CSS/SVG noise.
Don't: purple/blue gradients, glassmorphism or `backdrop-filter`, soft rounded cards (> 4 px), pill buttons, emoji, Inter/system fonts, drop-shadow glows except ember on active/primary, circular icon medallions, raster textures, copying AoE IV assets or frames, new hard-coded colours or font sizes, unprefixed global class names.
