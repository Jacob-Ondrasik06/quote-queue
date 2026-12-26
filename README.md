# Quote Queue

**[Open the working demo](https://jacob-ondrasik06.github.io/quote-queue/)** · [Sample CSV](sample.csv) · [Decision rules](queue.mjs) · [Tests](test/queue.test.mjs)

A service business has a spreadsheet of estimates. A customer just replied, another opted out, and two rows look like revisions of the same job. Which quotes should the owner review today?

Quote Queue sorts the file, explains each decision and prepares editable drafts. The owner chooses exactly what leaves the tool. It runs in the browser and has no connection to an inbox or CRM.

[![Quote Queue showing a fictional office repaint estimate and a draft awaiting approval](preview.png)](https://jacob-ondrasik06.github.io/quote-queue/)

## Try a decision

1. Open **Check data**. Two Westside Bikes estimates share a customer. Both are held for review.
2. Return to **Due now**. Edit the Maple Works draft and choose **Approve for export**. Change one word and watch the approval disappear.
3. Approve the edit and export the drafts. The file contains only the approved row. **Decision log** gives you a separate record of every input and the reason for its treatment.

On the fictional June 18 sample, the five-day rule puts 3 quotes in the queue, flags 3, delays 1 and excludes 3. The $7,450 total is the value of the three quotes. The demo has no sales or conversion data.

## Use a spreadsheet

Try an anonymized UTF-8 CSV with these six columns in any order. Extra columns are ignored. Use one row per quote and put commas inside quotes.

```csv
quote_id,customer,service,amount,last_contact,status
Q-1048,Maple Works,office repaint,"$3,800.00",2026-06-06,open
```

- Use YYYY-MM-DD for the last customer interaction and positive US dollar amounts up to $999,999,999.99. The review date starts at the local calendar date for imports.
- **Do not contact** on a row blocks matching customer names throughout the file. Closed, won, lost, replied, paused, expired and other recognized stop states are excluded.
- Only **open** can enter the queue. Unknown states, ambiguous dates, invalid amounts, missing fields, duplicate IDs and multiple unresolved records for a name require review.
- The queue sorts by days since contact, then by amount. It includes the threshold day. Changing the file, date or rule clears approvals and edits after confirmation.
- Maximum 1 MB, 5,000 quotes, 50 columns and 1,000 characters per field. Broken CSV structure stops the import and preserves the previous list.

## Engineering decisions

[One module](queue.mjs) handles parsing, classification and export in both Node.js and the browser. The first pass builds indexes for opt-outs, IDs and customer names so row order cannot bypass a block. The second applies the rules. Amounts use integer cents and ages use UTC calendar boundaries. Export fields are quoted and formula-like prefixes get a leading apostrophe. The interface renders imported names as text.

The app uses no remote scripts or storage APIs. Its content security policy disables outbound data connections. Import, edit and export work in memory. Downloaded files remain on your device and can contain sensitive information.

## Run locally

Use Node.js 22 or newer for the CLI and tests. No dependency install or API key is required.

```sh
node --test
node report.mjs sample.csv 2026-06-18 5
python -m http.server 8000 --bind localhost
```

Open [localhost:8000](http://localhost:8000). The CLI writes an unapproved decision log to standard output and exits with an error on invalid input. It never edits the input file. For a CSV on disk, redirect the output to a new filename.

## Where the tool stops

Customer matching normalizes case, spaces and Unicode. It can miss aliases and merge unrelated names. The file may also be missing recent replies or opt-outs. Verify contact permissions separately. Drafts use a fixed template. There is no automated outreach, customer database, or background sync.

I used AI assistance for implementation and testing. This is a working demonstration with fictional data. The next useful test is a timed comparison against a real, anonymized batch, including corrections.

**Still sorting quotes manually?** [Tell me what your spreadsheet looks like](https://www.linkedin.com/in/jacob-ondrasik/) using column names only. [Workflow Payback](https://jacob-ondrasik06.github.io/workflow-payback/) can help you judge whether adapting this would be worth the cost.
