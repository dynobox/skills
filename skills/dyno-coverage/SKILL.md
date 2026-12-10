---
name: dyno-coverage
description: |
  Generate a self-contained interactive HTML coverage explorer that maps a
  skill's SKILL.md (and any supporting guides/references) to its Dynobox test
  files, scenarios, and assertions. Use when the user asks to visualize skill
  coverage, map dyno assertions back to SKILL.md lines, see which skill rules
  are tested or untested, or build an interactive coverage HTML report for a
  skill's dynos.
---

# Dyno Coverage

Generate a single self-contained HTML file (`index.html`) showing a 2:1 split
view:

- **Left pane**: The skill's `SKILL.md` (and any secondary guide/reference
  docs) rendered as Markdown with a **Markdown / Raw Lines** toggle. Every
  line that drives an assertion is highlighted.
- **Right pane**: A collapsible **File → Scenario → Assertion** tree with
  search, optional pass/fail status badges, and bidirectional click/hover
  linking. Clicking a highlighted line jumps to (or filters to) its assertions;
  clicking an assertion scrolls to its driving lines.

Always generate the HTML using the bundled `scripts/build-coverage.mjs` script.
Do not hand-write the HTML, CSS, or JavaScript.

## Workflow

1. **Locate the skill docs and dyno files.**
   - Read the target skill's `SKILL.md` with 1-based line numbers.
   - If the skill is a stub that loads a live CLI guide (for example `rex` or
     `orca-cli`) or relies on `references/*.md` files covered by the dynos,
     include those files as additional `docs` entries.
   - Read every `*.dyno.{mjs,js,ts,mts,yaml,yml}` file covering the skill.

2. **Map every assertion to its driving source lines.**
   - For each file → scenario → assertion, find the exact 1-based inclusive
     line range(s) `{ doc, start, end }` in the skill document(s) that mandate
     that behavior.
   - Prefer tight, accurate line ranges (the exact rule, example command, or
     prohibition) rather than whole sections.
   - Include a short one-line `note` that says what the assertion checks.
     Write it like a test name: a lowercase phrase with no closing period,
     for example `consults the skill file before acting`. Scenario names use
     the same style, and the coverage page shows notes next to them.
   - Assign a `kind` pill from: `skill`, `cmd`, `not`, `seq`, `anyOf`, `tool`,
     `artifact`, `http`, `mcp`, `verify`, `msg`.
   - Include scenario `status` (`"pass"` or `"fail"`) only if you have real
     observed run results; otherwise omit `status`.

3. **Write a coverage manifest JSON file.**
   Use this exact shape:

   ```json
   {
     "title": "My Skill Coverage",
     "skillName": "my-skill",
     "docs": [
       {
         "id": "skill",
         "label": "SKILL.md",
         "subtitle": "skill instructions",
         "path": "../SKILL.md"
       }
     ],
     "tree": [
       {
         "id": "file-1",
         "file": "my-skill.dyno.mjs",
         "title": "[my-skill] core behavior",
         "scenarios": [
           {
             "id": "happy-path",
             "name": "handles the primary workflow",
             "prompt": "Read .agents/skills/my-skill/SKILL.md, then ...",
             "assertions": [
               {
                 "id": "a-1-1",
                 "kind": "skill",
                 "code": "skill.referenced(\"my-skill\")",
                 "note": "consults the skill file before acting",
                 "refs": [{ "doc": "skill", "start": 1, "end": 4 }]
               }
             ]
           }
         ]
       }
     ]
   }
   ```

   Paths in `docs[].path` are resolved relative to the manifest JSON file
   (or absolute paths). `scripts/build-coverage.mjs` also accepts canonical
   `dyno.coverage.json` v1 manifests (`version: 1`, `docs`, `mappings`).

4. **Build the HTML with `scripts/build-coverage.mjs`.**

   ```sh
   node <dyno-coverage-dir>/scripts/build-coverage.mjs <manifest.json> --out <output.html>
   ```

   - Default output path: `<target-skill-root>/dyno/index.html` unless the user
     requests another path.
   - The script validates that every `doc.path` exists and every
     `{ doc, start, end }` range is within bounds. If validation fails, fix the
     manifest and re-run until it exits `0`.
   - Remove temporary manifest files if you created one only as an intermediate
     step (unless the user wants the manifest kept).

5. **Report the coverage summary.**
   - Link to the generated HTML file.
   - Summarize counts: files, scenarios, assertions, and covered lines per doc.
   - Call out 2–4 notable uncovered sections or rules in the skill if the user
     may want to expand test coverage next.

## Guardrails

- Do not modify the target skill's `SKILL.md` or existing `*.dyno.*` files.
- Never invent or guess line numbers — verify every `start`/`end` against the
  actual file lines before building.
- Never hand-author the HTML output when `scripts/build-coverage.mjs` is
  available.
