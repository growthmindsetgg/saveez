# Design skills vetting record

Date: 2026-12-01/02. Purpose: find UI and UX skills that help SaveEZ look like a polished fintech
product, and make sure nothing unvetted runs in this repo.

Rules followed:
- External files were fetched with `gh api` at a pinned commit into an empty scratchpad folder
  (outside the repo) and treated as data. Nothing fetched was executed, installed or sourced.
- Every file of a candidate was read in full before a verdict. A skill is only copied into
  `.claude/skills/` if it is text only (markdown or inert CSS), with no executable scripts, hooks,
  install steps that run, or network calls.
- Automated scan on every fetched file: `curl|wget|bash -c|eval|base64|atob|fromCharCode|\u202e|ignore (all|previous)|\.env|private key|secret|fetch\(|http`,
  a hidden-Unicode scan (zero-width, bidi overrides, tag characters; run with a UTF-8 locale) and a
  search for long base64-like runs. Hits were then read in context.
- No TLS errors were bypassed. No npm packages were installed.

## External candidates

| Candidate | Source and commit | Files | What was checked | Verdict |
|---|---|---|---|---|
| **refactoring-ui** | https://github.com/s0xDk/refactoring-ui-skill @ `48872143abb0a8feb6d9bf58e222afbd800210b0` (MIT for the write-up; the book itself is not included) | SKILL.md, references/diagnose.md, references/systems.md, references/techniques.md, assets/tokens.css, README.md, LICENSE (all read) | Pattern hits were only documentation links and a `git clone` example in the README (not copied). No scripts, no hidden Unicode, no encoded blobs, no instructions aimed at the agent beyond design guidance | **CLEAN. Copied** to `.claude/skills/refactoring-ui/` (SKILL.md, references/, assets/tokens.css, LICENSE; README not copied). One edit: a LOCAL NOTE under the front matter saying which SaveEZ docs outrank it (now DIRECTION-V3.md and FINISH-LAYER.md; updated 2026-12-02, the V2 Neon Block wording is retired) and that tokens.css is reference only |
| Vercel Web Interface Guidelines | https://github.com/vercel-labs/web-interface-guidelines @ `434b7f91364665f2f733b310ec54809bf8f37937` (MIT) | AGENTS.md, command.md, README.md, install.sh, LICENSE (all read) | Markdown is clean. `install.sh` downloads `command.md` from the unpinned `main` branch with `curl` into several agent folders: read, never run, not copied | **CLEAN (text), not copied**: the same commit is already installed as the pinned user skill `web-design-guidelines`. Note: its "Title Case" copy rule conflicts with SaveEZ's sentence case |
| Anthropic frontend-design | https://github.com/anthropics/skills @ `e4bb5d960d87126ff3b3a8af1a104b7db67560ba`, `skills/frontend-design/` | SKILL.md, LICENSE.txt (read) | Text only. Content matches the installed user copy line for line; the only difference `diff` showed is line endings (CRLF vs LF) | **CLEAN, not copied** (already installed) |
| rauno.me interfaces | https://github.com/raunofreiberg/interfaces @ `81f523a5b469ba1ea877fef262588f3b4b65d31f` | README.md read (the other 12 files are the website's own code, fonts and lockfile; not fetched) | Clean text. The repository has no licence | **CLEAN as reading material, not copied** (no licence). Paraphrased in DIRECTION-V2.md references |
| pols.dev slop.md (anti-slop design law) | https://pols.dev/slop.md | none | Fetch failed: the server presented a certificate for a different host (`*.up.railway.app`). TLS was not bypassed | **NOT VETTED** |
| Impeccable | https://github.com/pbakaus/impeccable @ `f203ac0b2912b3ae147bc1a6a2c82ddb940d2e3e` (Apache-2.0) | tree listed only (about 5,700 entries) | Ships executables (`scripts/impeccable`, `impeccable.cmd`), a 567 KB `live-browser.js`, agent hooks (`.agents/hooks.json`) and per-agent configs. Too large to read in full | **REJECTED unread**: not text only and not fully auditable. No claim that it is malicious |
| taste-skill | https://github.com/Leonxlnx/taste-skill @ `952435f63acece7d2fcb4b4d3c1786c1c43603e0` (MIT) | tree listed only (about 1,800 entries) | `install.sh`, many `.js` and `.mjs` assets (`pick.mjs`, `check.mjs`, `bake.mjs`, component scripts), CI workflow | **REJECTED unread**: not text only and not fully auditable. The installed `redesign-existing-projects` skill appears to come from this family and is markdown only |
| neobrutalism-components | https://github.com/ekmas/neobrutalism-components @ `d9bc68914485a1d7761c7c48a7d10c23844e8468` (MIT) | `public/r/styling/lime.json` read | Not a skill: a shadcn component registry. Used only as a reference for typical values | **Not applicable** (reference only, nothing copied) |

## Skills already installed for this user (C:\Users\Admin\.claude\skills)

These were installed earlier; the ones that came from repos with scripts carry a "LOCAL NOTE
(installed markdown-only after a security review)". In this pass the design-related ones were
scanned with the same pattern list and the hidden-Unicode scan: no hits that matter (only prose
mentions such as "ignore previous instructions" inside the skills' own warnings, and an `npx`
example inside avoid-ai-design's DESIGN.md template, which is documentation). None of the design
skills contains a script file. SKILL.md files were read in full for avoid-ai-design,
make-interfaces-feel-better (plus surfaces.md), redesign-existing-projects and frontend-design;
for the others the front matter and section structure were read.

Ranking for "polished fintech, not vibe coded":

| Rank | Skill | Why |
|---|---|---|
| 1 | refactoring-ui (new, project) | Fixed scales and hierarchy rules: the direct cure for radius and size soup |
| 2 | avoid-ai-design | Names the exact tells (outlined card kit, navy dark mode SD9, near-black plus acid green SD2) and insists on one system across pages |
| 3 | make-interfaces-feel-better | Concentric radii, tabular figures, press states, icon stroke matching |
| 4 | improve-ui | Read-only audit that writes handoff plans; good for the page sweep |
| 5 | web-design-guidelines (pinned Vercel copy) | Forms, focus, loading and number rules |
| 6 | emil-design-eng | Interaction polish and motion judgement |
| 7 | redesign-existing-projects | Useful audit checklist. Since DIRECTION-V3 and FINISH-LAYER.md, SaveEZ allows grain on ink surfaces and exactly one glass chip (the landing NextBuyCard), but still no spotlight borders, no pointer-following glow and no stock imagery; use the audit and those two techniques only as FINISH-LAYER.md specifies |
| 8 | frontend-design | Strong on direction and copy; best for the landing hero |
| 9 | animate, choreograph, review-animations, improve-animations | Motion work on fx classes |
| 10 | mobile-native | Phone polish |
| 11 | ux-copy, fixing-accessibility, accessibility-review, design-critique | Copy and a11y passes |
| 12 | color-expert | Palette and contrast questions |
| 13 | awwwards-web-design | Marketing site only; too heavy for app screens |
| n/a | dataviz | Listed in the session, but no SKILL.md was found under C:\Users\Admin\.claude |

## What is in the repo now

- `.claude/skills/refactoring-ui/` (SKILL.md with LOCAL NOTE, references/diagnose.md, references/systems.md, references/techniques.md, assets/tokens.css, LICENSE). Text and inert CSS only.

Nothing else was copied. Re-vet before updating any copy: fetch at a new pinned commit into an empty
folder, read every file, rerun the scans, update this table.
