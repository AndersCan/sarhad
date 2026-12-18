// Fails on a .bumpy/*.md file that names another package or asks for a major. Run by `npm run bump:check`.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { bumpProblems } from "./bump-files.ts";

const root = new URL("../", import.meta.url);
const pkg: string = JSON.parse(readFileSync(new URL("package.json", root), "utf8")).name;
const dir = fileURLToPath(new URL(".bumpy/", root));
const failures: string[] = [];
for (const file of readdirSync(dir)) {
  if (!file.endsWith(".md") || file === "README.md") continue;
  for (const problem of bumpProblems(readFileSync(dir + file, "utf8"), pkg)) failures.push(`.bumpy/${file}: ${problem}`);
}
if (failures.length > 0) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log("bump:check ok");
