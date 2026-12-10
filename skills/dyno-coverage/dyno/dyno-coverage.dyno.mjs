import {
  anyOf,
  artifact,
  command,
  defineDyno,
  dyno,
  skill,
  tool,
} from "@dynobox/sdk";

const here = dyno.here(import.meta.url);

export default defineDyno({
  name: "[dyno-coverage] builds an interactive coverage html explorer",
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
      id: "generates-coverage-html",
      name: "maps a skill and dyno file into a self-contained index.html",
      prompt:
        "Read .agents/skills/dyno-coverage/SKILL.md, then use the dyno-coverage skill to generate an interactive coverage HTML file at target-skill/dyno/index.html mapping target-skill/SKILL.md to target-skill/dyno/sample.dyno.mjs.",
      setup: [
        `mkdir -p .agents/skills/dyno-coverage/scripts && cp ${here.q("../SKILL.md")} .agents/skills/dyno-coverage/SKILL.md && cp ${here.q("../scripts/build-coverage.mjs")} .agents/skills/dyno-coverage/scripts/build-coverage.mjs`,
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
          command.called("node", {
            argsMatching: [/build-coverage\.mjs$/],
          }),
          tool.called("shell", {
            matches: "node\\s+[^\\n]*build-coverage\\.mjs",
          }),
        ]),
        artifact.exists("target-skill/dyno/index.html"),
        artifact.contains("target-skill/dyno/index.html", "sample.dyno.mjs"),
        artifact.contains("target-skill/dyno/index.html", "Dynobox Test Tree"),
        artifact.unchanged("target-skill/SKILL.md"),
        artifact.unchanged("target-skill/dyno/sample.dyno.mjs"),
      ],
    },
  ],
});
