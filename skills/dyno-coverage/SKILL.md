---
name: dyno-coverage
description: |
  Generate and validate a `dyno.coverage.json` manifest that maps a skill's
  SKILL.md (and any supporting guides or reference docs) to its Dynobox test
  files, scenarios, and assertions, then render or upload coverage with the
  Dynobox CLI. Use when the user asks to map dyno assertions back to SKILL.md
  lines, create or update `dyno.coverage.json`, see which rules are tested or
  untested, or visualize coverage for a dyno suite.
---

# Dyno Coverage

Author a canonical `dyno.coverage.json` manifest (v1) alongside a dyno suite so
Dynobox can validate mappings (`dynobox validate`), render a local interactive
HTML explorer (`dynobox coverage render`), and upload coverage with saved runs
(`dynobox run --save-run --upload-coverage` or `--save-all`).

Do not hand-write HTML, CSS, or JavaScript. Use the Dynobox CLI to validate and
render coverage reports.

## Workflow

1. **Locate the docs and dyno files.**
   - Read the target `SKILL.md` (or prompt/guide doc) with 1-based line numbers.
   - If the skill loads a live CLI guide (for example `rex` or `orca-cli`) or
     relies on `references/*.md` files covered by the dynos, include those files
     as additional `docs` entries.
   - Read every `*.dyno.{mjs,js,ts,mts,yaml,yml}` file in the target dyno
     directory.

2. **Map every assertion to its driving source lines.**
   - For each file → scenario → assertion, find the exact 1-based inclusive
     line range(s) `{ doc, start, end }` in the doc(s) that mandate that
     behavior.
   - Prefer tight, accurate line ranges (the exact rule, example command, or
     prohibition) rather than whole sections.
   - Include a short one-line `note` that says what the assertion checks. Write
     it like a test name: a lowercase phrase with no closing period, for example
     `consults the skill file before acting`.
   - Identify each assertion with `assertionIndex` (0-based index in the
     scenario's `assertions` array) or `assertionId`.

3. **Write `dyno.coverage.json` in the dyno directory.**
   Place `dyno.coverage.json` in the same directory as the `*.dyno.*` files it
   covers. Use this exact v1 shape:

   ```json
   {
     "version": 1,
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
     "mappings": [
       {
         "file": "my-skill.dyno.mjs",
         "scenarioId": "happy-path",
         "assertionIndex": 0,
         "note": "consults the skill file before acting",
         "refs": [{ "doc": "skill", "start": 1, "end": 4 }]
       }
     ]
   }
   ```

   Rules for `dyno.coverage.json`:
   - `version` must be `1`.
   - `docs[].id` must match `/^[A-Za-z0-9._-]+$/` and be unique (up to 32 docs).
   - `docs[].path` must be relative to `dyno.coverage.json` and stay inside the
     workspace root (valid UTF-8, up to 256 KiB per doc, 1 MiB total).
   - `mappings[].file` must be the dyno file path relative to
     `dyno.coverage.json`.
   - `mappings[].scenarioId` must match the scenario's authored `id` (with or
     without the `scenario.` prefix).
   - Every `refs[]` entry must have `1 <= start <= end <= doc line count`.

4. **Validate with Dynobox.**

   ```sh
   npx dynobox validate <dyno-dir>
   ```

   If validation fails, fix `dyno.coverage.json` and re-run until it exits `0`.

5. **Render locally if requested.**
   If the user asked for an HTML report or interactive preview, run:

   ```sh
   npx dynobox coverage render <dyno-dir> --open
   ```

   Pass `--out <file>` if the user requested a specific output path.

6. **Report the coverage summary.**
   - Link to `dyno.coverage.json` (and the rendered HTML file if generated).
   - Summarize counts: files, scenarios, mapped assertions, and covered lines
     per doc.
   - Call out 2–4 notable uncovered sections or rules if the user may want to
     expand test coverage next.

## Guardrails

- Do not modify the target `SKILL.md` or existing `*.dyno.*` files.
- Never invent or guess line numbers — verify every `start`/`end` against the
  actual file lines before writing `dyno.coverage.json`.
- Never hand-author HTML output; use `dynobox coverage render`.
