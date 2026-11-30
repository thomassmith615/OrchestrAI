// Fails on syntax errors and stray console.log calls in src/.
import { readdirSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

let problems = 0;
for (const file of readdirSync("src").filter((f) => f.endsWith(".js"))) {
  const path = `src/${file}`;
  try {
    execFileSync(process.execPath, ["--check", path], { stdio: "pipe" });
  } catch (error) {
    problems++;
    console.error(`${path}: ${String(error.stderr).trim()}`);
  }
  if (/console\.log\(/.test(readFileSync(path, "utf8"))) {
    problems++;
    console.error(`${path}: console.log left in source`);
  }
}
console.log(problems ? `${problems} problem(s)` : "lint: clean");
process.exit(problems ? 1 : 0);

