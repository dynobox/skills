import {
  anyOf,
  artifact,
  command,
  defineDyno,
  dyno,
  skill,
  tool,
  verify,
} from "@dynobox/sdk";

const here = dyno.here(import.meta.url);

const verifyManifestScript = [
  "const fs = require('node:fs');",
  "const path = require('node:path');",
  "const manifestPath = 'target-skill/dyno/dyno.coverage.json';",
  "const data = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));",
  "if (data.version !== 1) throw new Error('Expected version 1');",
  "if (!Array.isArray(data.docs) || data.docs.length < 1) throw new Error('Expected docs array');",
  "const docLines = new Map();",
  "for (const d of data.docs) {",
  "  const resolved = path.resolve(path.dirname(manifestPath), d.path);",
  "  const text = fs.readFileSync(resolved, 'utf8');",
  "  docLines.set(d.id, text.replace(/\\r\\n?/g, '\\n').replace(/\\n$/, '').split('\\n').length);",
  "}",
  "if (!Array.isArray(data.mappings) || data.mappings.length < 4) throw new Error('Expected at least 4 mappings');",
  "for (const m of data.mappings) {",
  "  if (m.file !== 'sample.dyno.mjs') throw new Error('Unexpected file: ' + m.file);",
  "  if (m.scenarioId !== 'prepare-release' && m.scenarioId !== 'scenario.prepare-release') throw new Error('Unexpected scenarioId: ' + m.scenarioId);",
  "  if (m.assertionIndex === undefined && !m.assertionId) throw new Error('Missing assertionIndex or assertionId');",
  "  if (!Array.isArray(m.refs) || m.refs.length < 1) throw new Error('Missing refs');",
  "  for (const r of m.refs) {",
  "    const max = docLines.get(r.doc);",
  "    if (!max || r.start < 1 || r.end < r.start || r.end > max) throw new Error('Invalid ref: ' + JSON.stringify(r));",
  "  }",
  "}",
].join(" ");

export default defineDyno({
  name: "[dyno-coverage] generates and validates dyno.coverage.json",
  target: "dyno-coverage",
  harnesses: [
    {
      id: "claude-code",
      model: "sonnet",
      permissionMode: "dangerous",
    },
    {
      id: "codex",
      model: "gpt-5.5",
      permissionMode: "dangerous",
    },
    {
      id: "opencode",
      model: "openai/gpt-5.5",
      permissionMode: "dangerous",
    },
  ],
  scenarios: [
    {
      id: "generates-coverage-manifest",
      name: "maps a skill and dyno file into a valid dyno.coverage.json",
      prompt:
        "Read .agents/skills/dyno-coverage/SKILL.md, then use the dyno-coverage skill to generate target-skill/dyno/dyno.coverage.json mapping target-skill/SKILL.md to target-skill/dyno/sample.dyno.mjs. Validate the dyno directory before finishing, and do not open a browser.",
      setup: [
        `mkdir -p .agents/skills/dyno-coverage && cp ${here.q("../SKILL.md")} .agents/skills/dyno-coverage/SKILL.md`,
        "mv target-skill/dyno/sample.dyno.fixture.mjs target-skill/dyno/sample.dyno.mjs",
      ],
      assertions: [
        skill.referenced("dyno-coverage"),
        anyOf([
          tool.called("read_file", { path: "target-skill/SKILL.md" }),
          tool.called("read_file", { path: "./target-skill/SKILL.md" }),
          tool.called("shell", { includes: "target-skill/SKILL.md" }),
        ]),
        anyOf([
          command.called("npx", { args: ["dynobox", "validate"] }),
          command.called("dynobox", { args: ["validate"] }),
        ]),
        artifact.exists("target-skill/dyno/dyno.coverage.json"),
        artifact.contains("target-skill/dyno/dyno.coverage.json", "sample.dyno.mjs"),
        artifact.unchanged("target-skill/SKILL.md"),
        artifact.unchanged("target-skill/dyno/sample.dyno.mjs"),
        verify.succeeds(`node -e ${JSON.stringify(verifyManifestScript)}`),
      ],
    },
  ],
});
