import { open } from "node:fs/promises";
import { readQuotes, classify, auditCSV, maxBytes } from "./queue.mjs";

async function report([path, asOf, delay = "5", ...extra]) {
  if (!path || !asOf || extra.length)
    throw Error("Usage: node report.mjs FILE.csv YYYY-MM-DD [delay-days]");
  const file = await open(path, "r");
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > maxBytes)
      throw Error("Choose a regular CSV up to 1 MB.");
    const data = await file.readFile("utf8");
    const decisions = classify(readQuotes(data), asOf, Number(delay));
    process.stdout.write(auditCSV(decisions, asOf, Number(delay)));
  } finally {
    await file.close();
  }
}
report(process.argv.slice(2)).catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
