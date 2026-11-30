# Study Screen — UX Reorganization

Status: In progress (0/23 fully accepted; UX-01 through UX-17 implementation committed)

Branch: `feature/study-screen-ux-reorganization`

## Objective

Prioritize the question and answer, group controls by scope, and reduce vertical overhead while preserving TV usability.

## Constraints

- No API, database, business logic, permission or dependency changes.
- Preserve existing functionality and applied filter semantics.
- Separate commits for implementation tasks where practical; update task status with evidence.
- No merge or deployment before final Owner approval.
- Section names are structural, not additional visible labels.

## Target layout

```text
Languages (left)     Font size (center)     Session actions (right)
Deck title                                        [Filters (37/37)]
35 cards remaining
Expanded filter settings (when open, full width)
[Delete]                               [Repeat]
Question
Answer
Card metadata
Prev                                       Next
```

## Stage 1 — Structure and visual hierarchy

- [ ] **UX-01** — Separate Session Controls, Deck Context and Card Content; controls belong to their respective scope.
  - Structural implementation: `e824ed41cc5d570243dfa59106535530d7466117`.
  - Verified by source readback and reversible wrapper-only change check. Containers use `display: contents` to preserve existing layout until later tasks.
  - Pending acceptance: Delete and Repeat relocation implemented in UX-07/08; runtime/build and visual checks not executed. Do not count as fully accepted yet.
- [ ] **UX-02** — Move deck title above filters and progress; visible regardless of filter expansion.
  - Implementation: `9e32b69b6e5f452c2e291e4c6f1638c5bbbceee2`.
  - Source readback confirms title precedes filters and Remaining, outside the expandable filter component. Reversible change check confirms only the title moved.
  - Pending runtime/build and visual acceptance checks.
- [ ] **UX-03** — Add a subtle horizontal divider between deck context and card content.
  - Implementation: `7632b21b1146afbfa91dbc9ae90e1d1cb11396ae`.
  - Source readback confirms a single decorative, non-focusable divider at the active card boundary; 1px theme border, .5rem vertical margins, full width. No divider in the no-card branch. Insertion-only check passed.
  - Pending runtime/build and visual acceptance checks.

## Stage 2 — Filters and progress

- [ ] **UX-04** — Make collapsed Filters and sorting control compact, with icon, applied count and expansion indicator.
  - Implementation: `69b1af7a71450cde4c73cf40bca8084271a2e841`, `ea6d49cb15001e951d17e69373a3a0c716d18632`.
  - Source readback confirms content-width summary with max-width constraint, decorative filter icon, rotating chevron, preserved native details/summary interaction and localized applied count. Filter settings and handlers unchanged.
  - Pending build, browser and visual acceptance checks.
- [ ] **UX-05** — Expand filter settings to full available width; preserve all filters, sorting, Apply, Cancel and Clear All.
  - Implementation: `b8992143402ece4ecc3f462cf59d80ff0e1a94f9`.
  - CSS-only change: outer details and expanded settings/read-only summary use full available width with border-box sizing; compact trigger unchanged. Source readback and reversible change checks passed; StudyClassification.tsx blob unchanged, including all controls and handlers.
  - Pending build, browser and visual acceptance checks.
- [ ] **UX-06** — Place Remaining badge beside filters; both counts stay visible and retain existing update semantics.
  - Implementation: `f770946ea2fd4ddab76437d864d2745b05f74bdf`, `776c87b6d08e171a716d56cc17fb01176d2a40f1`, `1e11b57f565ea9fa7b88c1f2460118333948c978`.
  - Source readback confirms Remaining in native summary alongside applied count, theme-aware badge and wrapping; original standalone badge retained when applied classification is absent. Both counters use existing session fields, History retained. Badge is part of disclosure click target. Repeat remains in its existing row.
  - Pending build, browser and visual acceptance checks.

## Stage 3 — Card controls

- [ ] **UX-07** — Move Delete to the left of card actions; preserve danger styling, confirmation and Owner/Collaborator permissions.
  - Implementation: `d90aa91bd3cfcfba1b38d1ab0dae92c4803d5180`, `ec446f9b7ec7f1cd31a0ea078642bb0884b55f73`.
  - Source readback and reversible move check passed: single Delete button in left-aligned card actions after divider, existing canEdit guard, confirmation, disabled state, API and reload unchanged. Danger border, button dimensions and tooltip styling preserved; obsolete toolbar separator removed. Repeat remains in deck row until UX-08.
  - Pending build, browser, permission regression and visual acceptance checks.
- [ ] **UX-08** — Group Delete on the left and Repeat on the right immediately above the question.
  - Implementation: `7b0f617c7a456f5ea210971cdb338715d5144480`, `a25faad25ee7501541b99344a1dbd4739bb48c0a`.
  - Source readback confirms shared card actions row, Delete permission guard scoped to button only, unchanged Repeat control and handler, right alignment even without Delete, and preserved standalone Remaining fallback. Empty deck row removed for classified sessions.
  - Pending build, browser and visual acceptance checks.
- [ ] **UX-09** — Keep general toolbar right-aligned and compact: font size, language, Refresh, Timer, Fullscreen and Pause/Exit.
  - Implementation: `c6c36338f0148f399a4c128a3fbdd75b8999167f`.
  - CSS-only change: right-align wrapped toolbar rows, constrain width, reduce gap/padding and normalize language group margin. Source readback and reversible CSS change check passed; App.tsx unchanged, all session controls and handlers retained, Delete/Repeat outside toolbar. Button minimum dimensions unchanged.
  - Pending build, browser and visual acceptance checks.

## Stage 4 — Consistency and compatibility

- [ ] **UX-10** — Optimize spacing without unnecessary vertical gaps.
  - Implementation: `91a3654004ac6a641acfa46bbb88368f26552899`.
  - CSS-only spacing scoped to active study screen: reset margins on display: contents wrappers, normalize session toolbar row margin, apply .35rem deck and question spacing and .5rem card sibling spacing. Source readback and reversible insertion check passed; App.tsx unchanged. Existing divider, typography and control sizes retained.
  - Pending build, browser and visual acceptance checks; actual rendered spacing not measured.
- [ ] **UX-11** — Verify contrast and readability in Light and Dark themes.
  - Implementation: `4a50b4f2b83450b0348ed3edd40c6915de5c6d98`.
  - Static WCAG relative-luminance audit (Dark/Light): primary text on surface 15.24/13.93; muted text 9.77/6.14; Remaining text 11.72/6.87; Delete on control 8.02/5.98; timer 12.40/6.64. Control border on control improved from 1.44/2.46 to 4.17/3.85 using existing toggle-border tokens. Source-link hover now uses control background (text contrast 12.26/11.71 instead of dark 1.24); Ask ChatGPT hover uses surface-raised. Decorative divider unchanged. Source readback passed.
  - Pending browser/computed-style and visual readability checks, including actual TV; static ratios are not a full accessibility audit.
- [ ] **UX-12** — Ensure responsive layout without horizontal overflow or overlap.
  - Implementation: `967736f367f36ddef7464724b76a1d6fc0be8abc`.
  - CSS-only responsive safeguards: constrain intrinsic widths, wrap card/size/navigation groups, normalize filter row margins, retain local table/code scrolling, and at <=780px use full-width toolbar, toolbar-relative tooltips, non-floating AI provider row and hide decorative toolbar dots. Existing <=760px single-column filter grid retained. Source readback passed; App.tsx unchanged.
  - Pending build and browser viewport/overflow/overlap measurements (including tooltip and expanded filter states), desktop/mobile/TV visual acceptance. No claim of verified absence of overflow yet.
- [ ] **UX-13** — Preserve TV remote navigation and visible focus.
  - Implementation: `d6beefa52fcf55f178aed5ff519beda51a144b32`.
  - CSS-only: consistent 3px theme focus outline on study interactive controls, including programmatic focus; visible Repeat track outline replaces invisible input outline; scroll margin for focused controls. Source readback passed; App.tsx unchanged, spatial moveFocus and keyboard dispatch retained.
  - Pending browser keyboard navigation, focus visibility/clipping and physical TV remote acceptance. No runtime tests executed.
- [ ] **UX-14** — Ensure logical tab order, accessible names and status announcements.
  - Implementation: `37980f4cf2ba675aa940a8992806066b9f15cbf5`, `8a44e9b96fb73c231c16b6dceb58a2d1d0cb2bee`.
  - Source readback confirms stable localized filter disclosure name, counts linked as descriptions and retained as polite status regions, named filter fieldset, timer role (no per-second live announcements), and Answer controls reference. Existing native tab order, labels, handlers and conditional controls retained; no positive tabindex added.
  - Pending browser tab traversal, accessibility tree and screen reader announcement checks, including nested AI provider links in Answer summary; no runtime accessibility acceptance yet.
- [ ] **UX-15** — Verify English and Bulgarian layouts.
  - Implementation: `b67ac83848609d232c214a3a3ed1536244b11ccd`.
  - Static review of StudyClassification and classificationLabels in both languages identified longer labels (e.g. Начин на създаване, Всички начини на създаване, Artificial Intelligence). Adaptive filter grid uses auto-fit with 10rem preferred minimum; existing single-column mobile breakpoint retained. Filter labels and buttons can wrap. Source readback passed; App.tsx and StudyClassification.tsx unchanged. Existing mixed-language UI labels retained; this task is layout compatibility, not full UI translation.
  - Pending build and rendered EN/BG layout checks on desktop/mobile/TV, including native select rendering and long labels; no runtime verification performed.
- [ ] **UX-16** — Verify Active, Complete, History and empty filtered result states.
  - Implementation: `bd51676c6685f2cd3764e71793b6706d2701c36e`.
  - Static state review: active card retains toolbar, deck context, card actions and navigation; Complete retains heading, read-only applied filters and Restart Session; History marker retained in both count variants. No-card classified sessions with eligibleTotal zero now explicitly distinguish empty filtered results from unavailable sessions, including Complete. Existing filter component and Back to library remain available. Source readback passed; no session transition or API changes.
  - Pending build and runtime state matrix (including actual zero-result API response, restart, history navigation and permissions); no browser acceptance performed.

## Stage 5 — Verification and release

- [ ] **UX-17** — Update affected automated tests.
  - Implementation: `c43a0509a023a1c6ed68016eaef99c7209189b0a`, `76798b50662f1f22b00a8948338eca41b69b2352`.
  - Updated existing Playwright study and deletion assertions for new structural groups, divider, accessible filter name, distinct applied/remaining counters, Answer ARIA reference, card-scoped Delete/Repeat and navigation locator. Existing permission, confirmation, filter draft, conflict, restart and history assertions retained. Source readback passed; no production code changed.
  - Pending test execution in UX-18/19; no claim of passing runtime tests or complete coverage of all visual states.
- [ ] **UX-18** — Run unit and integration tests.
  - Blocked: package.json requires Node >=24 and defines `npm test` as `vitest run`. Available execution environment has Node 22.16.0 / npm 10.9.2; repository checkout via git ls-remote failed (Could not resolve host: github.com). GitHub Actions branch query returned zero runs. No unit/integration tests executed; no pass/fail count available.
  - Resume on a Node 24+ checkout of this branch: `npm ci` then `npm test`; record actual exit code and test totals before acceptance. UX-19 not started.
- [ ] **UX-19** — Run Playwright tests.
- [ ] **UX-20** — Visually verify desktop, mobile and TV.
  - Screenshot regression: expanded Filters inherited accent-text on transparent background. Scoped foreground to text-primary in both states; commit `ccc24fa69f411808a48226c809f32bc934e1de5e`. Source readback passed; browser verification pending.
  - Owner-approved refinement: distinct theme-aware deck context surface, title above subdued localized remaining status, transparent Filters control, no surrounding horizontal dividers, modest spacing. Existing focus and status semantics retained. Updated Playwright assertion. Commits: `e920c82d21df3a42eb97c874655ec8e6dd49f2f2`, `72917e59db320b4eb7a52959fd6fe24102f1529b`, `585cb4bafb6bb83683ed74869703faaa1c05b9c2`. Source readback passed; runtime and visual acceptance pending.
  - Owner-approved minimalist refinement: transparent full-width toolbar and inactive controls, active language accent retained, theme-aware hover and existing focus outlines, subtle bottom divider, zero toolbar outer margin, reduced inline study padding, transparent outer panel border and Delete chrome, reduced card action spacing without shrinking hit areas. CSS commit: `2b162f501580b5d871343d5b2f1f79a412154e37`. Source readback passed; visual and runtime acceptance pending.
  - Final owner-approved design: full-width three-group toolbar in DOM order (languages, centered font size, session actions), Remaining before deck title, Filters right; compact vertical padding, subdued occurrence count and metadata, AI provider divider. Single-column toolbar at <=1000px preserves controls and wrapping. Implementation commits: `2f0b8774ee2087b2b527a03fe553a88863272b86`, `d28848d88b3e1df3cd9cb0bbf1ecb40ab8c57c40`, `c6ee35c27cab1eb2a30fc4949889f8d6cecb87fe`, `4f49f4dddaf4f655e93cb621cdd9bbbb5b0c8918`. Source readback passed; runtime, geometry, dark theme and TV checks pending.
  - Owner-approved variant B supersedes the earlier two-row UX-02/04/06 layout: deck title left, compact Filters (eligible/scope) and independent Remaining status right, wrapping on narrow screens. Full-width panel below uses a native button with aria-expanded/aria-controls and retains draft state while hidden. Full accessible filter name retained. Commits: `b25e3ae587c18fa1e0108256be5ed8a8c144eee3`, `2da59f62d1191b226ad1d27e74099d83c0702495`, `959667335acbca66785fd7bdc7a7a5fc1b54cc73`, `cadbf4ca2b71ff64cef6934ccab3a6a75789c769`. Source readback passed; build, Playwright, remote navigation and rendered layout pending.
  - Owner-approved compact filter summaries: All / Всички for unselected filters, contextual accessible names retained; selected summaries and read-only Complete descriptions unchanged. Updated affected Playwright locator. Commits: `eace0c9cc895cd292366b85795123e4bee637c54`, `cfe29f96b639775592b8e720e8ede0344107f0f9`. Source readback passed; runtime tests pending.
  - Owner screenshot review identified vertically centered sorting buttons and uneven filter disclosure heights. Follow-up fixes: `f1a67d9176f57fe843966ea4229c398e3511fbf3`, `7e8e5995966cea0d1af73c7350eff439c71a6bd4`. Scoped sort row bottom alignment, shared control sizing and spacing, equal-height filter summaries using subgrid with flex fallback. Source readback passed; rendered alignment, expanded filters and TV compatibility still require verification. No test execution or deployment.
- [ ] **UX-21** — Regression-check filtering, sorting and study session behavior.
- [ ] **UX-22** — Obtain final Owner approval.
- [ ] **UX-23** — Merge and deploy only after approval; perform production smoke test.

## Tracking

Mark tasks complete only after their acceptance criteria are met. Record commit references and verification results. Physical TV checks require access to the device; do not mark them complete based solely on browser emulation.

## In-study answer visibility preference

- Implementation committed; acceptance pending. Show answer beside Repeat shares the existing persisted `answersOpen` setting with Start/Resume. Explicit changes update the current answer and clear prior per-card overrides; manual disclosure retains existing per-card history behavior. Enabling cancels the timer; disabling starts a new countdown if enabled. Completed sessions remain read-only. No schema migration. Playwright assertions added for toggle and manual disclosure; runtime tests not executed.

## Light-mode color refinement

Soften the focused study container outline (#dce2eb), Answer header border (#b5c0d0), metadata border (#cdd5e0) and metadata text (#606c80). Preserve the existing high-contrast focus indicators on interactive descendants, navigation controls, accent and dark theme. Visual and accessibility acceptance pending browser/TV verification.

Dark-mode counterpart: soften the focused study container outline (#343e56), Answer header border (#596680), metadata border (#46516a) and metadata text (#aab6ce). Interactive focus indicators remain unchanged. Browser and TV acceptance pending.

## Neutral Graphite light theme

Owner selected Neutral Graphite: background #ededed, surface #f8f8f8, raised surface #ebebeb, controls #e6e6e6, accent #404040, primary text #252525, muted #666666. Neutralize light-only focus, borders and code surfaces; retain semantic danger/error colors and syntax highlighting. Dark theme unchanged. Visual and runtime acceptance pending.

## Airy light theme refinement

Owner selected Airy instead of Neutral Graphite: background #f5f5f5, surface #ffffff, raised surface #f3f3f3, controls #eeeeee, accent #303030. Keep neutral text, focus and semantic colors; dark theme unchanged. Visual and runtime acceptance pending.

## Airy component refinement

Owner approved lighter decorative borders (#e5e5e5), near-white controls (#f7f7f7), raised surfaces (#fafafa), medium-weight buttons/labels (500), headings (600), and softer active controls (gray fill, dark text, distinct border). Retain stronger input borders, visible focus, and checked-state cues; scope to light theme only. Browser/TV and accessibility acceptance pending.

## Airy violet state accent

Owner approved the reference-inspired neutral Airy palette with violet #8064c7 reserved for checkbox, toggle, progress and keyboard/remote focus states. Logo, primary buttons and panels remain neutral; raised surfaces #f7f7f7, controls #f5f5f5, active button fill #e3e3e3. Dark mode unchanged. Browser/TV acceptance pending.

## Dark violet refinement

Owner approved retaining navy background #101321, surface #181d30, raised surface #202741 and controls #252e48. Active buttons use #414963 with light text; headings 600 and controls/labels 500. Violet #b09ae8 is reserved for checkbox, toggle, progress and focus states; neutral logo/accent #bcc6df. Dark hover and inline-code colors harmonized with palette. Approved light theme unchanged. Browser/TV and accessibility acceptance pending.

## Quiet delete affordance

Owner approved neutral idle delete icon in both themes, red icon and subtle tinted background on hover/focus, and standard violet focus outline. Existing native window.confirm remains unchanged (browser-controlled buttons cannot be styled with application CSS). Permissions and deletion behavior unchanged. Visual acceptance pending.
