# MindPeek Design System (`DESIGN.md`)

## 1. Visual Direction & Philosophy
MindPeek is a playful yet crisp AI guessing experience centered on **Zeeckoo**, a dark-navy peeking cat companion set against soft lavender and crisp white cards. Every screen fits comfortably within a focused single-stage viewport with generous whitespace, organic curved lavender backdrops, and zero visual clutter (no eyebrows, no promotional taglines, no fake statistics).

## 2. Typography Pairing & Research Summary
Evaluated 3 contemporary SIL OFL variable typefaces across Typewolf, Google Fonts, and Fontshare:
1. **Plus Jakarta Sans** (Google Fonts, SIL OFL 1.1, Variable `200–800`): Geometric-humanist warmth with open apertures and characterful display proportions. **Selected for Display & Headings** (`700–800`).
2. **Onest** (Google Fonts, SIL OFL 1.1, Variable `100–900`): Crisp screen-optimized grotesque with clean legibility and tabular clarity at small UI sizes. **Selected for Body, Answer Controls & Leaderboard Numerals** (`400–600`).
3. **Outfit** (Google Fonts, SIL OFL 1.1): Clean geometric display, rejected for UI body/tables due to wider horizontal footprint on dense 5-answer rows.

### Fluid Scale (`clamp()` from `360px` to `1440px+`)
- `--text-display`: `clamp(2.35rem, 1.7rem + 2.6vw, 3.65rem)` (`line-height: 1.02`, `letter-spacing: -0.03em`)
- `--text-h2`: `clamp(1.45rem, 1.2rem + 1.1vw, 2.05rem)` (`line-height: 1.16`, `letter-spacing: -0.02em`)
- `--text-h3`: `clamp(1.15rem, 1.05rem + 0.45vw, 1.375rem)` (`line-height: 1.28`, `letter-spacing: -0.01em`)
- `--text-body`: `clamp(0.95rem, 0.92rem + 0.16vw, 1.0625rem)` (`line-height: 1.55`, `max-width: 56ch`)
- `--text-sm`: `clamp(0.84rem, 0.82rem + 0.08vw, 0.9rem)` (`line-height: 1.4`)

## 3. Color Tokens (WCAG AA Verified)
### Light Theme (Default)
- `--bg-outer`: `#EAE7FA` (ambient stage frame)
- `--bg-canvas`: `#F7F6FE` (main card canvas)
- `--bg-surface`: `#FFFFFF` (interactive cards & wells)
- `--bg-subtle`: `#ECE8FC` (lavender wells, progress track, guess capsule)
- `--bg-organic`: `#E5E0FA` (soft organic wave backdrop)
- `--ink-primary`: `#161439` (16.9:1 on `#FFFFFF`, 15.6:1 on `#F7F6FE`)
- `--ink-secondary`: `#4C476E` (8.1:1 on `#FFFFFF`)
- `--accent`: `#5B3DF5` (6.2:1 with `#FFFFFF` label text)
- `--accent-deep`: `#4125C9` (tactile bottom lip & hover depth)
- `--accent-brand`: `#5B3DF5` (Mind**Peek** accent span)
- `--border`: `#DCD6F6`
- `--border-strong`: `#C5BCEE`
- `--success`: `#157F58` / `--success-bg`: `#E7F7F0`
- `--danger`: `#C53050` / `--danger-bg`: `#FDF0F3`

### Dark Theme (`[data-theme="dark"]`)
- `--bg-outer`: `#0C0A1B`
- `--bg-canvas`: `#15122A`
- `--bg-surface`: `#1E1A39`
- `--bg-subtle`: `#28234A`
- `--bg-organic`: `#221D42`
- `--ink-primary`: `#F3F1FF` (14.4:1 on `#1E1A39`)
- `--ink-secondary`: `#BEB8DF` (8.2:1 on `#1E1A39`)
- `--accent`: `#6345F7` (5.3:1 with `#FFFFFF` text)
- `--accent-deep`: `#4628D1`
- `--accent-brand`: `#A592FF` (7.1:1 on `#15122A`)
- `--border`: `#322C5B`
- `--border-strong`: `#473F7D`
- `--success`: `#34D399` / `--success-bg`: `#133429`
- `--danger`: `#FB7185` / `--danger-bg`: `#3B1A26`

## 4. Bespoke Tactile Control Grammar
- **Primary Sculpted Actions (`Start Game`, `Continue`, `Play Again`, `Save Score`)**: Asymmetric speech-tab silhouette (`border-radius: 18px 18px 18px 6px`) with a `3px` tactile depth lip (`box-shadow: 0 4px 0 var(--accent-deep)`), `translateY(2px)` press compression, and animated SVG chevron glide on hover (no static `→` text arrows, no generic pill/rectangular boxes).
- **Navigation / Utility Controls (`Leaderboard`, `Back`, `Home`, `Quit`, `Undo`)**: Corner-notched ghost controls (`border-radius: 13px 13px 4px 13px`, `1.5px solid var(--border-strong)`) with inline icons (`>= 44px` tap height on touch viewports).
- **Theme Toggle**: Circular `44x44px` tactile dial with rotating Sun/Moon icon state.
- **5 Answer Keycap Controls**: Tactile keycap geometry (`border-radius: 14px 14px 14px 5px`, `border-bottom-width: 3px`) split into primary certainty (`Yes`, `No`) and nuanced modifiers (`Probably`, `Probably Not`, `Don't Know`), each displaying an unobtrusive keyboard shortcut badge (`1`–`5`) on pointer devices.
- **Category Tiles**: Chamfered tiles (`border-radius: 18px 18px 6px 18px`) with custom SVG icons, distinct selected border/tint, and keyboard arrow/tab focus rings.

## 5. Layout & Motion Rules
- **Single-stage centered canvas**: Maximum `1060px` wide stage with subtle organic lavender SVG backdrops and generous breathing room (`clamp(20px, 4vw, 48px)`).
- **Tiered Motion**: GPU-composited transitions (`transform`, `opacity`, `background-color`, `border-color` in `120–220ms`), Zeeckoo SVG eye/ear/paw choreography keyed to game state, and strict `@media (prefers-reduced-motion: reduce)` fallbacks.
