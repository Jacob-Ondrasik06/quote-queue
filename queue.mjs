// One decision engine for the browser and the read-only command line report.
export const columns = [
  "quote_id",
  "customer",
  "service",
  "amount",
  "last_contact",
  "status",
];
export const maxBytes = 1_000_000;
const day = 86_400_000;
const tidy = (value) => value.trim().replace(/\s+/gu, " ");
const key = (value) => tidy(value.normalize("NFKC")).toLowerCase();
const normalize = (value) => key(value).replace(/[-_ ]+/g, " ");

// CSV with quoted fields, embedded newlines, doubled quotes, CRLF and optional BOM.
// Reject structural errors for the whole file rather than shift values between columns.
export function parseCSV(input) {
  if (new TextEncoder().encode(input).length > maxBytes)
    throw Error("Use a CSV under 1 MB.");
  const text = input.replace(/^\uFEFF/, "");
  if (/[\u0000\uFFFD]/u.test(text))
    throw Error("Use a UTF-8 CSV without invalid characters.");
  const records = [];
  let row = [],
    value = "",
    quoted = false,
    afterQuote = false;
  const fail = () => {
    throw Error(
      "Check the quotation marks near record " + (records.length + 1) + ".",
    );
  };
  function field() {
    if (row.length >= 50 || value.length > 1000)
      throw Error("Limit files to 50 columns and 1,000 characters per field.");
    row.push(value);
    value = "";
    afterQuote = false;
  }
  function line() {
    field();
    if (row.length > 1 || row[0].trim()) records.push(row);
    row = [];
    if (records.length > 5001) throw Error("Use at most 5,000 quotes.");
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') value += c;
      else if (text[i + 1] === '"') {
        value += '"';
        i++;
      } else {
        quoted = false;
        afterQuote = true;
      }
    } else if (c === ",") field();
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      line();
    } else if (afterQuote) fail();
    else if (c === '"') {
      if (value) fail();
      quoted = true;
    } else value += c;
  }
  if (quoted) fail();
  if (row.length || value.length || afterQuote) line();
  return records;
}

function calendar(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const stamp = Date.parse(value + "T00:00:00Z");
  return Number.isFinite(stamp) &&
    new Date(stamp).toISOString().slice(0, 10) === value
    ? stamp
    : null;
}

function cents(value) {
  if (!/^\$?(?:\d{1,9}|\d{1,3}(?:,\d{3}){1,2})(?:\.\d{1,2})?$/.test(value))
    return null;
  const [whole, fraction = ""] = value.replace(/[$,]/g, "").split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

export function readQuotes(input) {
  const [header, ...rows] = parseCSV(input);
  if (!header)
    throw Error("Choose a CSV with a header and at least one quote.");
  const fields = header.map((h) => normalize(h).replaceAll(" ", "_"));
  if (new Set(fields).size !== fields.length)
    throw Error("Each column needs a unique heading.");
  const missing = columns.filter((c) => !fields.includes(c));
  if (missing.length)
    throw Error("Missing columns — " + missing.join(", ") + ".");
  if (!rows.length) throw Error("Add at least one quote below the header.");
  return rows.map((row, i) => {
    if (row.length !== fields.length)
      throw Error(
        "Record " +
          (i + 2) +
          " has the wrong number of columns. Quote values containing commas.",
      );
    const quote = Object.fromEntries(
      columns.map((c) => [c, tidy(row[fields.indexOf(c)])]),
    );
    return { ...quote, record: i + 2 };
  });
}

const optOut = new Set([
  "do not contact",
  "opted out",
  "opt out",
  "unsubscribe",
  "unsubscribed",
  "dnc",
]);
const stopped = new Set([
  "won",
  "lost",
  "closed",
  "declined",
  "accepted",
  "cancelled",
  "canceled",
  "expired",
  "paused",
  "replied",
]);
function count(map, name) {
  if (name) map.set(name, (map.get(name) || 0) + 1);
}

export function classify(quotes, asOf, threshold) {
  const today = calendar(asOf);
  if (today === null) throw Error("Choose a valid review date.");
  if (!Number.isInteger(threshold) || threshold < 1 || threshold > 365)
    throw Error("Choose a delay of 1 to 365 days.");
  const ids = new Map(),
    customers = new Map(),
    blocked = new Set();
  for (const q of quotes) {
    const name = key(q.customer);
    count(ids, key(q.quote_id));
    if (optOut.has(normalize(q.status)) && name) blocked.add(name);
    if (!stopped.has(normalize(q.status))) count(customers, name);
  }

  const decisions = quotes.map((q) => {
    const status = normalize(q.status),
      name = key(q.customer);
    const date = calendar(q.last_contact);
    const age = date === null ? null : (today - date) / day;
    const amount = cents(q.amount);
    const result = (bucket, reason) => ({
      ...q,
      age,
      cents: amount,
      bucket,
      reason,
    });
    if (optOut.has(status) || blocked.has(name))
      return result("skip", "A matching customer has a do-not-contact flag.");
    if (stopped.has(status))
      return result(
        "skip",
        "Status is " + status + ". Leave this quote out of follow-up.",
      );
    const issues = [];
    if (status !== "open") issues.push("Verify the status");
    if (!q.quote_id || !name || !q.service)
      issues.push("Fill in the quote ID, customer and service");
    if (ids.get(key(q.quote_id)) > 1)
      issues.push("Resolve a repeated quote ID");
    if (customers.get(name) > 1)
      issues.push("Check multiple records for this customer");
    if (date === null || age < 0)
      issues.push("Check the last contact date (YYYY-MM-DD)");
    if (!amount) issues.push("Check the amount in USD");
    if (issues.length) return result("check", issues.join(". ") + ".");
    if (age < threshold) {
      const remaining = threshold - age;
      return result(
        "wait",
        "Review again in " + remaining + (remaining === 1 ? " day." : " days."),
      );
    }
    return result(
      "due",
      "Open for follow-up. Last contact was " +
        age +
        (age === 1 ? " day" : " days") +
        " ago, meeting the " +
        threshold +
        "-day rule.",
    );
  });
  // Avoid monetary rankings that can hide old jobs. Input order breaks exact ties.
  return decisions.sort((a, b) =>
    a.bucket === "due" && b.bucket === "due"
      ? b.age - a.age || b.cents - a.cents
      : ["due", "check", "wait", "skip"].indexOf(a.bucket) -
        ["due", "check", "wait", "skip"].indexOf(b.bucket),
  );
}

export function draft(q) {
  if (q.bucket !== "due") return "";
  return (
    "Hi " +
    q.customer +
    ",\n\nJust checking in on the quote for " +
    q.service +
    ". Do you have any questions, or would it help to go over the details together?\n\nThanks!"
  );
}

function cell(value) {
  let text = String(value ?? "");
  // Quote every field, escape quotes, and neutralize formula prefixes for spreadsheets.
  if (/^[\s\p{Cf}]*[=+@\-＝＋＠－]|^[\r\n\t]/u.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}

function csv(rows) {
  return rows.map((row) => row.map(cell).join(",")).join("\r\n") + "\r\n";
}

export function auditCSV(decisions, asOf, days, approvals = new Map()) {
  return csv([
    [
      "record",
      ...columns,
      "as_of",
      "delay_days",
      "bucket",
      "reason",
      "approved_for_export",
    ],
    ...decisions.map((q) => [
      q.record,
      ...columns.map((c) => q[c]),
      asOf,
      days,
      q.bucket,
      q.reason,
      q.bucket === "due" && approvals.get(q.record)?.trim() ? "yes" : "no",
    ]),
  ]);
}

export function approvedCSV(decisions, approvals) {
  return csv([
    ["quote_id", "customer", "service", "amount_usd", "draft"],
    ...decisions
      .filter((q) => q.bucket === "due" && approvals.get(q.record)?.trim())
      .map((q) => [
        q.quote_id,
        q.customer,
        q.service,
        (q.cents / 100).toFixed(2),
        approvals.get(q.record),
      ]),
  ]);
}
