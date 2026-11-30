# Motion (step 6)

Motion must explain, guide or reward. If removing an animation loses nothing, remove it.

## Principles

- **Choreography:** one focal movement at a time. Related elements move together, with a small stagger (40–80ms).
- **Physics:** fast out, slow settle (ease-out for entrances, ease-in-out for moves). Nothing bounces unless the brand is playful.
- **Durations:** micro-interactions 120–200ms; entrances 320–560ms; hero and scene transitions 600–900ms; never longer than 1.2s for UI.
- **Scroll:** reveal content as it enters, tie only decorative parallax to scroll, and never hijack or snap the scroll unless the page is a deliberate story and works with keyboard and trackpad.
- **Content first:** text and primary images must be readable before or without animation. Never hide the LCP element behind an entrance animation.

## Implementation, in this order of preference

1. **CSS transitions and keyframes** on `transform` and `opacity` only (and `filter` sparingly).
2. **Scroll-driven animations** (`animation-timeline: view()` / `scroll()`), guarded with `@supports`, with a static fallback.
3. **View Transitions API** for page and state transitions where supported.
4. **IntersectionObserver** to toggle classes for reveals.
5. **A motion library** (e.g. GSAP, Motion) only for sequencing CSS cannot express. Load it lazily, only on pages that use it, and pin its version.

Avoid animating layout properties (width, height, top, left, margin), and avoid long `will-change` lists. Keep each animation on the compositor.

## Reduced motion (required)

```css
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation-duration: .01ms !important; animation-iteration-count: 1 !important;
    transition-duration: .01ms !important; scroll-behavior: auto !important; }
}
```

Replace movement with opacity or nothing; content must remain fully usable.

## Video and 3D

Use video or WebGL only when it shows the product better than anything else. Use a poster image, `preload="none"` or lazy start, muted and `playsinline`, and pause when off-screen. Generated motion assets can come from `hyperframes` (see skill-orchestration.md).
