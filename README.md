# Job board

A personal job board for product design roles.

- **Before you apply:** a table of design roles pulled every morning from public Ashby, Greenhouse and Lever job boards, sorted by a fit score you can tune.
- **After you apply:** a board by status (Applied, Interviewing, Offer, Rejected, Withdrawn).
- **Work-search record:** every employer contact by week (Sunday to Saturday), with office address and contact, ready to export as CSV.

## How it works

| Part | Where |
| --- | --- |
| Companies checked each morning | `config/sources.json` |
| Fetch script (Python, no installs) | `tools/fetch_jobs.py` |
| Job feed it writes | `data/jobs.json`, `data/status.json` |
| Site | `index.html`, `style.css`, `app.js` |
| Daily run + deploy | `.github/workflows/update.yml` |

Jobs from LinkedIn, Y Combinator's Work at a Startup and anywhere else go in with **Add a job**, since those sites have no public feed.

## Your data stays in your browser

Statuses, notes, work-search contacts, jobs you add and fit settings are saved in your browser's local storage, not in this public repo. Use **Backup and import → Download backup** regularly, and **Restore from backup** on a new computer or browser.

## Common edits

- **Add a company:** add a row to `config/sources.json`. The slug is the company name in its job board URL, e.g. `jobs.ashbyhq.com/linear` → `linear`. Then run the workflow from the Actions tab.
- **Change the fit score defaults:** `DEF_FIT` near the top of `app.js`. You can also change weights and keywords on the site itself.
- **Refresh jobs now:** Actions tab → "Update jobs and deploy" → Run workflow.
