# Quality gates and scoring (steps 8–10)

## Gates (all must pass before calling the work done)

| Gate | Pass when |
|---|---|
| Performance | LCP ≤ 2.0s, CLS ≤ 0.05, INP ≤ 200ms (mid-range mobile); JS shipped per page as small as the stack allows; images sized and in modern formats; fonts subset and preloaded |
| Accessibility | WCAG 2.2 AA: semantic landmarks and headings, alt text, labels, keyboard path, visible focus, contrast, reduced motion, no content only in images |
| Responsiveness | No horizontal overflow; layouts designed at 360, 390, 768, 1024, 1440, 1920px |
| Bilingual / RTL | `lang`/`dir` set; logical properties; mirrored directional icons; Arabic typography tuned; no clipped or overlapping text |
| Content | No lorem ipsum, placeholder images, fake logos, fake reviews or invented numbers; spelling checked in both languages |
| Identity | One signature element used consistently; passes the anti-"AI-generated" check (creative-direction.md) |
| Originality | Nothing copied from reference or competitor sites |

## Score out of 100

| Criterion | Weight | What earns full marks |
|---|---|---|
| Beauty and craft | 25 | Typography, spacing, alignment and imagery are flawless at every breakpoint |
| Distinctiveness and identity | 20 | Unmistakably this brand; one strong idea; nothing generic |
| Usability and UX | 20 | Clear journey, effortless on mobile, accessible, states complete |
| Performance | 15 | Gates met with margin; motion smooth at 60fps |
| Conversion and trust | 10 | Clear offer, real proof, strong CTA hierarchy |
| Motion and interaction | 10 | Purposeful, cinematic and smooth; graceful with reduced motion |

Score each criterion with evidence (a screenshot name, a metric, a line of code). Below 90 overall, or below 80% on any criterion, means another improvement pass. Be honest; a generous score helps nobody.

## Review loop

1. Run the visual audit (visual-qa.md) and read the screenshots yourself, page by page, mobile first.
2. List defects by severity: broken > inaccessible > slow > ugly > could be better.
3. Fix from the top of the list, re-run the audit, and re-score.
4. Stop when the gates pass and the score is at least 90, or when the remaining issues need the owner (content, assets, decisions). List those.
