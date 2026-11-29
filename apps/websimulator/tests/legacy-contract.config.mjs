import { fileURLToPath } from "node:url";

export default {
  root: fileURLToPath(new URL("../", import.meta.url)),
  cacheDir: fileURLToPath(new URL("../outputs/contract-cache", import.meta.url)),
  test: {
    dir: fileURLToPath(new URL("../../server/", import.meta.url)),
    include: ["tests/simulator-diagnostics.test.ts", "tests/contracts/websimulator.test.ts"],
    reporters: ["default"]
  }
};
