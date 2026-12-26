import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import {
  columns,
  parseCSV,
  readQuotes,
  classify,
  approvedCSV,
  auditCSV,
  draft,
} from "../queue.mjs";
import { sample, reviewDate } from "../sample.mjs";

const header = columns.join(",");
const row = "1,Cedar Co,paint,500.01,2026-06-13,open";
const read = (data) => readQuotes(header + "\n" + data);
const decide = (data, days = 5) => classify(read(data), reviewDate, days);
const sampleResults = classify(readQuotes(sample), reviewDate, 5);
const root = new URL("../", import.meta.url);

test("download and in-memory demo agree, including cents and counts", () => {
  assert.equal(
    readFileSync(new URL("sample.csv", root), "utf8").replaceAll("\r", ""),
    sample,
  );
  assert.deepEqual(
    sampleResults.map((q) => q.bucket),
    [
      "due",
      "due",
      "due",
      "check",
      "check",
      "check",
      "wait",
      "skip",
      "skip",
      "skip",
    ],
  );
  assert.equal(
    sampleResults
      .filter((q) => q.bucket === "due")
      .reduce((n, q) => n + q.cents, 0),
    745000,
  );
});
test("BOM, quoted separators, newlines, escaped quotes and CRLF", () => {
  const [q] = readQuotes(
    "\uFEFF" +
      header +
      '\r\n1,"Last, First","a ""small""\r\nwall","$1,200.01",2026-01-01,open\r\n',
  );
  assert.equal(q.service, 'a "small" wall');
  assert.equal(q.customer, "Last, First");
  assert.equal(classify([q], reviewDate, 5)[0].cents, 120001);
});
test("order and extra fields do not influence the result", () => {
  const [q] = readQuotes(
    "Status,Last Contact,Amount,Service,Customer,Quote ID,extra\nOPEN,2026-01-01,7,garden,Maple,6,ignored",
  );
  assert.equal(classify([q], reviewDate, 5)[0].bucket, "due");
  assert.equal(Object.hasOwn(q, "extra"), false);
});
test("malformed or ambiguous records fail as a whole", () => {
  for (const value of [
    '"no end',
    '"text"x',
    'wo"rd',
    "1,x,y,1,000,2025-01-01,open",
    "bad\0",
  ])
    assert.throws(() => read(value));
  assert.throws(() => readQuotes("quote_id,customer\n2,A"), /status/);
  assert.throws(() => readQuotes(header + ",Status\n"), /unique/);
  assert.throws(() => readQuotes(header), /at least/);
});
test("resource limits bound work", () => {
  assert.throws(() => parseCSV("a".repeat(1000001)), /1 MB/);
  assert.throws(() => read(Array(5001).fill(row).join("\n")), /5,000/);
  assert.throws(() => parseCSV("a".repeat(1001)), /1,000/);
});
test("threshold inclusive, delay configurable, newest wait", () => {
  assert.equal(decide(row)[0].bucket, "due");
  assert.equal(decide(row, 6)[0].bucket, "wait");
  assert.throws(() => decide(row, 0));
  assert.throws(() => classify(read(row), "2026-02-29", 5));
});
test("dates preserve calendar days across DST and leap day", () => {
  const older = (date) => read(row.replace("2026-06-13", date));
  assert.equal(classify(older("2026-03-07"), "2026-03-09", 2)[0].age, 2);
  assert.equal(classify(older("2024-02-29"), "2024-03-01", 1)[0].age, 1);
  for (const date of ["2026-02-29", "03/04", "2026-06-19", ""])
    assert.equal(classify(older(date), reviewDate, 5)[0].bucket, "check");
});
test("unknown status, missing fields and invalid amounts never produce a draft", () => {
  for (const bad of ["0", "-1", "2.004", "USD 500", "1e6", "", '"$2,3"'])
    assert.equal(decide(row.replace("500.01", bad))[0].bucket, "check");
  for (const value of ["Cedar Co", "paint", "open"])
    assert.equal(draft(decide(row.replace(value, ""))[0]), "");
  assert.equal(decide(row.replace("open", "pending"))[0].bucket, "check");
});
test("exclude closed, paused, replied and opted out even with invalid amounts", () => {
  for (const s of [
    "won",
    "Lost",
    "closed",
    "paused",
    "replied",
    "do_not_contact",
    "DNC",
    "opted-out",
  ]) {
    const [q] = decide(row.replace("open", s).replace("500.01", ""));
    assert.equal(q.bucket, "skip");
    assert.equal(draft(q), "");
  }
});
test("opt-out propagates across customer names, independent of order", () => {
  const other = "2, CEDAR  co ,roof,300,2026-01-01,do not contact";
  for (const pair of [
    [row, other],
    [other, row],
  ])
    assert.deepEqual(
      decide(pair.join("\n")).map((q) => q.bucket),
      ["skip", "skip"],
    );
});
test("duplicate records are held, including open copies of won quotes", () => {
  for (const pair of [
    [row, row.replace("Cedar Co", "Jane")],
    [row, row.replace("1,", "2,")],
  ]) {
    assert.deepEqual(
      decide(pair.join("\n")).map((q) => q.bucket),
      ["check", "check"],
    );
  }
  assert.deepEqual(
    decide(row + "\n" + row.replace("open", "won")).map((q) => q.bucket),
    ["check", "skip"],
  );
});
test("oldest first, with larger amount breaking ties", () => {
  const data =
    row + "\n2,B,paint,1000,2026-06-13,open\n3,C,paint,200,2026-06-01,open";
  assert.deepEqual(
    decide(data).map((q) => q.quote_id),
    ["3", "2", "1"],
  );
});
test("export requires explicit approval, eligible row and nonblank text", () => {
  const approvals = new Map([
    [2, 'Hi "Maple",\nhello!'],
    [3, "   "],
    [5, "blocked"],
  ]);
  const output = parseCSV(approvedCSV(sampleResults, approvals));
  assert.equal(output.length, 2);
  assert.equal(output[1].at(-1), approvals.get(2));
  assert.equal(output[1][3], "3800.00");
  const audit = parseCSV(auditCSV(sampleResults, reviewDate, 5, approvals));
  assert.equal(audit.length, 11);
  assert.equal(audit.filter((a) => a.at(-1) === "yes").length, 1);
});
test("formula-like cells get a neutral prefix on both export paths", () => {
  const data = decide(row.replace("Cedar Co", "=1+2"));
  const approvals = new Map([[2, " \t@SUM(1)"]]);
  assert.equal(parseCSV(approvedCSV(data, approvals))[1][4], "' \t@SUM(1)");
  assert.equal(parseCSV(auditCSV(data, reviewDate, 5))[1][2], "'=1+2");
});
test("CLI emits the same unapproved report and fails without a date", () => {
  const run = (...args) =>
    spawnSync(process.execPath, ["report.mjs", "sample.csv", ...args], {
      cwd: root,
      encoding: "utf8",
    });
  assert.equal(run(reviewDate).stdout, auditCSV(sampleResults, reviewDate, 5));
  assert.equal(run().status, 1);
  assert.equal(run().stdout, "");
});
