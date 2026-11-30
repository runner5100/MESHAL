# Design system (step 4)

Ship the system as code: CSS custom properties, or the project's token format (Tailwind theme, CSS-in-JS theme). Then build components only from tokens.

## Type

- **Pairing:** one display face and one text face at most, plus a mono face only if the product needs one. Use licensed or open-licence fonts (check the licence; prefer self-hosted WOFF2, subset, `font-display: swap`).
- **Arabic:** choose an Arabic family designed with its own proportions; never let the browser fall back. Open-licence families with good weights include IBM Plex Sans Arabic, Noto Kufi Arabic, Noto Naskh Arabic, Readex Pro and Almarai (check each licence and character coverage). Match the Latin face by tone, not by shape. Arabic needs a larger line-height (≈1.6–1.8 for text) and no letter-spacing.
- **Scale:** a modular scale (e.g. ratio 1.2–1.333) with fluid sizes via `clamp()`. 6–8 steps are enough. Body text is 16–18px on mobile and 17–20px on desktop; the measure is 60–75 Latin characters.
- **Hierarchy without noise:** size, weight and space before color. At most two weights per family on a page.

## Space and grid

- Spacing scale on a 4px base (4, 8, 12, 16, 24, 32, 48, 64, 96, 128, 192). Section padding comes from the top of the scale; luxury lives in generous, consistent space.
- 12-column grid on desktop, 4 on mobile, with gutters from the scale. Break the grid on purpose and rarely.
- Max content width per context: text about 680px, layouts about 1200–1440px.

## Color

- A neutral base (backgrounds, surfaces, text in 3–4 steps) plus **one** accent. Do not use gradients as a crutch. If the identity calls for one, keep it subtle and in one place only.
- Contrast: text ≥ 4.5:1, large text and UI ≥ 3:1. Test both themes if there is dark mode.
- Define semantic tokens (`--color-text`, `--color-surface`, `--color-accent`, `--color-border`, `--color-focus`), not raw hex in components.

## Shape, depth and imagery

- One radius family (e.g. 0, 6, 12, full) chosen for the identity. Shadows are soft, low and few; prefer borders and tone for depth.
- Images: real, art-directed, consistent crop and light; AVIF/WebP with `srcset` and sizes; explicit width and height (or `aspect-ratio`) to prevent layout shift.

## Motion tokens

Durations (120, 200, 320, 560, 900 ms) and easings (`--ease-out: cubic-bezier(.2,.7,.1,1)`, `--ease-in-out: cubic-bezier(.65,0,.35,1)`). See motion.md.

## RTL and bilingual

- Set `lang` and `dir` on `<html>`. Use logical properties everywhere (`margin-inline-start`, `padding-block`, `inset-inline-end`, `text-align: start`).
- Mirror directional icons (arrows, chevrons, progress), but not logos, media controls or numbers.
- Design both languages; Arabic text often runs 20–30% shorter or taller. Test long German or English strings and short Arabic ones.
- Numbers: decide on Western or Eastern Arabic digits per audience and keep it consistent.

## States and components

Every interactive component needs default, hover, focus-visible, active, disabled, loading, empty and error states. Focus rings are designed, never removed.
