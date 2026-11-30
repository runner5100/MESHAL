# Coordinating MESHAL skills (step 5)

This skill leads; the others are specialists. Call a specialist only for the step that needs it, and load nothing "just in case". In projects that enable MESHAL, skills are named `plugin:skill` (e.g. `frontend-design:frontend-design`); inside the MESHAL repository they use the plain name. Use only those that are enabled (`meshal status`).

| Step | Specialist | Use it for | Do not |
|---|---|---|---|
| 3–4 Direction and system | `frontend-design` | Committing to a bold aesthetic direction and avoiding generic choices | Let it pick a direction that conflicts with the chosen one |
| 4 Design system | `ui-ux-pro-max` | Searching its database for palettes, font pairings, UX guidelines and stack-specific rules that fit the direction | Copy a palette or style wholesale; adapt it to the identity |
| 6 Static brand assets | `canvas-design` | Posters, hero artwork, OG images, brand visuals as PNG/PDF | Use generated art where real product imagery is needed |
| 6 Motion assets | `hyperframes` | Short product films, animated explainers or hero loops rendered from HTML | Ship heavy video where CSS motion would do |
| Before building | `writing-plans` | Turning the approved direction into a step-by-step build plan for multi-page work | Write a plan for a single small section |
| While building | `test-driven-development` | Tests for interactive logic (forms, pricing calculators, filters) | Write tests for pure visual styling |
| Docs | `context7` (plugin) | Current framework and library APIs (Next.js, Tailwind, motion libraries) | Rely on memory for fast-moving APIs |
| QA | `playwright` (plugin) | Browser-based checks when the script is not available | Skip reading the screenshots yourself |
| Review | `ponytail-review`, `/pr-review-toolkit:review-pr` | Code review of the built pages | Run both on the same diff |
| Deploy | `vercel` (plugin) | Preview deployments | Deploy to production without the owner's approval |

## Order of work

`frontend-design` (direction) → `ui-ux-pro-max` (system data) → `writing-plans` (plan, if multi-page) → build with `test-driven-development` for logic → `canvas-design` or `hyperframes` for assets if needed → visual QA → review → preview deploy.

When two specialists disagree, the chosen creative direction and the quality gates decide.
