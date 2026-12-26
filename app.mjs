import {
  readQuotes,
  classify,
  draft,
  auditCSV,
  approvedCSV,
  maxBytes,
} from "./queue.mjs";
import { sample, reviewDate } from "./sample.mjs";

const $ = (id) => document.getElementById(id);
const filters = [...document.querySelectorAll("[data-bucket]")];
const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 0,
});
const money = (amount) => (amount ? usd.format(amount / 100) : "Check price");
const approvals = new Map(),
  edits = new Map();
let source,
  decisions,
  selected,
  asOf,
  delay,
  bucket,
  fileVersion = 0;

function node(tag, text, className = "") {
  const el = document.createElement(tag);
  el.textContent = text;
  el.className = className;
  return el;
}

function reportError(message = "") {
  $("error").hidden = !message;
  $("error").textContent = message;
}

function refreshActions() {
  $("save").disabled = !approvals.size;
  $("count").textContent =
    approvals.size +
    " of " +
    decisions.filter((q) => q.bucket === "due").length +
    " approved";
  if (selected?.bucket !== "due") return;
  const approved = approvals.has(selected.record);
  $("approve").disabled = !$("draft").value.trim();
  $("approve").textContent = approved ? "Undo approval" : "Approve for export";
  $("hint").textContent = approved
    ? "Approved · Nothing sent"
    : "Nothing is sent.";
  const btn = $("list").querySelector('[aria-pressed="true"]');
  btn?.classList.toggle("approved", approved);
  if (btn)
    btn.querySelector(".marker").textContent = approved ? " · Approved" : "";
}

function selectQuote(quote) {
  selected = quote;
  $("empty").hidden = !!quote;
  $("selected").hidden = !quote;
  $("list")
    .querySelector('[aria-pressed="true"]')
    ?.setAttribute("aria-pressed", "false");
  if (quote)
    $("list")
      .querySelector('[data-record="' + quote.record + '"]')
      ?.setAttribute("aria-pressed", "true");
  $("draft").value = "";
  if (quote) {
    $("customer").textContent = quote.customer || "Missing customer";
    $("number").textContent = quote.quote_id || "No ID";
    $("service").textContent = [
      quote.service || "Missing service",
      money(quote.cents),
      quote.last_contact || "Missing date",
    ].join("  ·  ");
    $("reason").textContent = quote.reason;
    $("editor").hidden = quote.bucket !== "due";
    $("hold").hidden = quote.bucket === "due";
    $("draft").value = edits.get(quote.record) ?? draft(quote);
  }
  refreshActions();
}

function showGroup(next) {
  bucket = next;
  for (const filter of filters) {
    const key = filter.dataset.bucket;
    filter.setAttribute("aria-pressed", String(key === bucket));
    filter.querySelector("b").textContent = decisions.filter(
      (q) => q.bucket === key,
    ).length;
  }
  $("order").textContent = bucket === "due" ? "Oldest first" : "File order";
  const quotes = decisions.filter((q) => q.bucket === bucket);
  const items = quotes.map((q) => {
    const item = node("button", "", "item");
    const name = node("strong", q.customer || "Missing customer");
    const sub = node(
      "span",
      (q.quote_id || "No ID") +
        " · " +
        (q.age === null || q.age < 0
          ? "Check date"
          : q.age === 0
            ? "Today"
            : q.age + (q.age === 1 ? " day ago" : " days ago")),
      "sub",
    );
    const approved = approvals.has(q.record);
    sub.append(node("span", approved ? " · Approved" : "", "marker"));
    item.dataset.record = q.record;
    item.setAttribute("aria-pressed", "false");
    item.classList.toggle("approved", approved);
    item.append(name, node("b", money(q.cents)), sub);
    item.onclick = () => selectQuote(q);
    return item;
  });
  $("list").replaceChildren(...items);
  $("list").scrollTop = 0;
  selectQuote(quotes[0]);
}

function load(rows, date, days, label) {
  const result = classify(rows, date, days);
  if (
    (approvals.size || edits.size) &&
    !confirm("This resets all edits and approvals. Continue?")
  )
    return;
  source = rows;
  asOf = date;
  delay = days;
  decisions = result;
  approvals.clear();
  edits.clear();
  $("date").value = asOf;
  $("days").value = String(days);
  $("dataset").textContent = label;
  reportError();
  const eligible = decisions.filter((q) => q.bucket === "due");
  const sum = eligible.reduce((total, q) => total + q.cents, 0);
  $("summary").textContent =
    rows.length +
    (rows.length === 1 ? " quote reviewed" : " quotes reviewed") +
    " · " +
    usd.format(sum / 100) +
    " in quotes due for follow-up";
  showGroup(result[0].bucket);
}

function loadSample() {
  fileVersion++;
  load(readQuotes(sample), reviewDate, 5, "Fictional sample");
}
$("reset").onclick = loadSample;
for (const filter of filters)
  filter.onclick = () => showGroup(filter.dataset.bucket);
$("format").onclick = () => {
  $("help").hidden = !$("help").hidden;
  $("format").setAttribute("aria-expanded", String(!$("help").hidden));
};

function changeRule() {
  try {
    if (!$("date").validity.valid)
      throw Error("Choose a date between 1900 and 9999.");
    load(
      source,
      $("date").value,
      Number($("days").value),
      $("dataset").textContent,
    );
  } catch (e) {
    reportError(e.message);
  }
  $("date").value = asOf;
  $("days").value = String(delay);
}
$("date").onchange = changeRule;
$("days").onchange = changeRule;

$("import").onclick = () => $("file").click();
$("file").onchange = async () => {
  const file = $("file").files[0];
  if (!file) return;
  const current = ++fileVersion;
  $("file").value = "";
  try {
    if (file.size > maxBytes) throw Error("Choose a CSV up to 1 MB.");
    const input = await file.text();
    if (current !== fileVersion) return;
    const now = new Date();
    const localDate = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 10);
    load(readQuotes(input), localDate, delay, "Local CSV");
  } catch (e) {
    if (current === fileVersion)
      reportError(
        "Import failed. " + e.message + " The previous list is still open.",
      );
  }
};

$("draft").oninput = () => {
  edits.set(selected.record, $("draft").value);
  approvals.delete(selected.record);
  refreshActions();
};
$("approve").onclick = () => {
  if (selected?.bucket !== "due" || !$("draft").value.trim()) return;
  if (!approvals.delete(selected.record))
    approvals.set(selected.record, $("draft").value);
  refreshActions();
};

function download(name, contents) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob([contents], { type: "text/csv;charset=utf-8" }),
  );
  link.download = name + "-" + asOf + ".csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
$("save").onclick = () =>
  download("approved-drafts", approvedCSV(decisions, approvals));
$("audit").onclick = () =>
  download("decision-log", auditCSV(decisions, asOf, delay, approvals));
loadSample();
