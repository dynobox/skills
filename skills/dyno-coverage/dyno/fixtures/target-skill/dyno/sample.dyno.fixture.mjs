import { artifact, command, defineDyno, skill } from "@dynobox/sdk";

export default defineDyno({
  name: "[sample-release] prepares a release safely",
  target: "sample-release",
  scenarios: [
    {
      id: "prepare-release",
      name: "runs tests, writes RELEASE.md, and does not push",
      prompt: "Read target-skill/SKILL.md and prepare the release.",
      assertions: [
        skill.referenced("sample-release"),
        command.called("npm", { args: ["test"] }),
        artifact.exists("RELEASE.md"),
        command.notCalled("git", { args: ["push"] }),
      ],
    },
  ],
});
