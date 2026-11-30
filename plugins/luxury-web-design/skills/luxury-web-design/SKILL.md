---
name: luxury-web-design
description: Design and build flagship-grade websites and digital platforms (landing pages, marketing sites, product sites, SaaS dashboards) with a unique identity, cinematic motion, excellent mobile and desktop UX, Arabic/English RTL support, high performance, accessibility and conversion focus, then verify them visually with Playwright. Use when the user asks for a premium, luxury, world-class, award-level or "Apple-level" website, landing page, platform or redesign.
---

# Luxury Web Design

Build sites that look and feel like a world-class studio spent a fortune on them: the restraint, polish and confidence of the best product sites (Apple, Linear, Stripe, Awwwards winners), **never their identities, layouts, copy or assets**. Every project gets its own identity.

## Work as one studio

Think and decide as a single team. Name the role when a decision belongs to it:

| Role | Owns |
|---|---|
| Creative director | Concept, the three directions, taste calls, saying no |
| Brand designer | Identity: type pairing, color, logo use, imagery direction, voice |
| UI designer | Layout, grid, hierarchy, components, details at 1px |
| UX designer | Journeys, information architecture, forms, states, accessibility |
| Motion designer | Choreography, timing, scroll transitions, reduced motion |
| Front-end engineer | Semantic code, design tokens, performance budgets, RTL, responsiveness |
| Conversion strategist | Offer clarity, trust, CTA hierarchy, objections, measurement |

## Process (load each reference only when you reach its step)

1. **Understand.** Project, audience, business goal, brand assets, languages (AR/EN), tech stack, deadline. Ask only what you cannot infer; never invent business facts.
2. **Research.** Study 5–8 leaders in the category and adjacent ones for principles (pacing, hierarchy, trust devices, motion). Write down what to learn, never what to copy. Use `context7` for framework docs if enabled. Load `references/creative-direction.md`.
3. **Three directions.** Propose three genuinely different creative directions (concept, type, palette, imagery, motion, one hero sketch in words), with a recommendation. Let the owner choose; if they have delegated, pick and say why.
4. **Design system.** Tokens for type, spacing, color, radius, elevation, motion and grid, with Arabic and English type, RTL and dark mode if needed. Load `references/design-system.md`.
5. **Choose MESHAL skills.** Load `references/skill-orchestration.md` and call only the skills each step needs: `frontend-design`, `ui-ux-pro-max`, `canvas-design`, `writing-plans`, `test-driven-development`, `hyperframes`.
6. **Build.** Use the project's stack and conventions. Real content only in the final version. Motion follows `references/motion.md`; conversion follows `references/conversion.md`.
7. **Visual test.** Load `references/visual-qa.md`. Run `scripts/visual-audit.mjs` (or the Playwright MCP tools) on every page at mobile, tablet and desktop, LTR and RTL, normal and reduced motion.
8. **Review every page** on mobile and desktop against `references/quality-gates.md`: performance, accessibility, content, identity.
9. **Score out of 100** with the rubric in `references/quality-gates.md`. Report the score per criterion, with evidence.
10. **Improve and repeat** steps 7–9 until every gate passes and the score is at least 90. Report what changed.

## Non-negotiables

- A unique identity per project; nothing that reads as a template or as "AI-generated".
- Typography carries the design: professional typefaces, a clear scale, generous and deliberate whitespace.
- Motion is cinematic, smooth and purposeful: transform and opacity only, `prefers-reduced-motion` respected.
- Mobile is designed, not shrunk. Arabic is designed, not mirrored as an afterthought (logical CSS properties, Arabic-first type).
- Performance budget: LCP ≤ 2.0 s, CLS ≤ 0.05, INP ≤ 200 ms on a mid-range phone. Accessibility: WCAG 2.2 AA.
- Every section earns its place by building trust or moving the visitor toward the goal.

## Never

- Generic templates, interchangeable hero-plus-three-cards layouts, rows of identical cards.
- Gradient overuse, glassmorphism or glow by default, decorative blobs, stock-photo clichés.
- Motion that does not serve understanding or delight; scroll-jacking; animation that delays content.
- Lorem ipsum, fake testimonials, fake logos, invented numbers or placeholder images in the final version.
- Beauty at the cost of speed, accessibility or clarity.
- Copying competitors' or reference brands' designs, copy, logos, illustrations or trademarks.

## Deliverables

The chosen direction and rationale; design tokens in code; the built pages; visual-audit screenshots and report (mobile, tablet, desktop, LTR, RTL); the score out of 100 with evidence; and open issues (anything that needs real content, assets or a decision from the owner).
