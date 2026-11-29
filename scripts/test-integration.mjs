import { spawnSync } from "node:child_process";

const image = process.env.MOZART_CONTAINER_TEST_IMAGE;
if (!image) {
  console.error("Integration tests require MOZART_CONTAINER_TEST_IMAGE (a locally available trusted Go 1.24 image pinned by digest).");
  process.exit(1);
}

for (const [args, message] of [
  [["info"], "Docker must be installed and its daemon accessible."],
  [["image", "inspect", image], `Docker image ${image} must be available locally.`],
]) {
  const result = spawnSync("docker", args, { stdio: "ignore" });
  if (result.status !== 0) {
    console.error(message);
    process.exit(1);
  }
}

const result = spawnSync(process.execPath, [
  "--test", "--test-name-pattern=^real container cannot write the original workspace$",
  "dist/tests/verification-integration.test.js",
], { stdio: "inherit" });
if (result.error) console.error(result.error.message);
process.exit(result.status ?? 1);
