# Signal Desk

An account-signal desk for a GTM motion like SpikedAI's.

SpikedAI's colleague joins your conversations. Nobody's problem is joining conversations, it is getting into them.
Signal Desk finds and ranks the accounts worth approaching, and writes the opening line for each.

Live: https://signal-desk-tejasravi05.vercel.app

## What it does

Pick a segment (or paste a list of company names). The app fetches public signals for each company, scores it
against a written rubric, and shows the score next to the reason and the source. Then it writes a first line and a
three-touch sequence per account, and exports the lot as a CSV you could load into a sequencer.

1. **Enrichment** — open go-to-market roles and the text of those job descriptions, plus recent news headlines.
2. **Scoring** — a fixed rubric with visible weights. Every point is attached to one signal.
3. **Opening lines** — one line per account, written from that account's own signal.
4. **Sequence and export** — three touches per account, CSV download.

## Where the data comes from

| Source | What it gives | Endpoint |
| --- | --- | --- |
| Greenhouse | open roles, job description text | `boards-api.greenhouse.io/v1/boards/<slug>/jobs` |
| Ashby | open roles, job description text | `api.ashbyhq.com/posting-api/job-board/<slug>` |
| Lever | open roles, job description text | `api.lever.co/v0/postings/<slug>?mode=json` |
| Google News RSS | funding and leadership headlines | `news.google.com/rss/search?q=...` |

All four are public and key-free. Nothing is bought, scraped behind a login, or invented.

Every signal on the page carries a link to the page it was read from. Open the job ad, search the description for the
tool name, and you should find it. If a company's board does not answer, the account says so and gets no score,
rather than a plausible-looking guess.

## The scoring rubric

Weights live in `lib/score.js` and are meant to be argued with.

| Signal | Points | Why it is worth points |
| --- | --- | --- |
| A conversation-intelligence tool named in a job ad (Gong, Chorus, Clari, Otter, Fireflies, Granola, Avoma, People.ai) | 22 | They already pay for call recording. The budget line exists; the gap is during the call, not after it. |
| An open revenue-leadership role (CRO, VP Sales, Head of Revenue Ops, Director of Revenue Ops) | 20 | A new revenue leader re-picks the stack in their first quarter. |
| A funding headline about the company | 18 | New money means bigger deals, which means security and procurement start joining the calls. |
| Go-to-market hiring velocity | 3-15 | They are adding selling capacity now. Scaled from the count of open GTM roles. |
| A leadership-change headline | 12 | Same reason as the leadership role, one step further along. |
| A sequencer named in a job ad (Salesloft, Outreach, ZoomInfo, Apollo) | 10 | Outbound is already a system, so follow-up has an owner. |
| A CRM named in a job ad (Salesforce, HubSpot) | 8 | Notes have somewhere to land. |

Bands: 65+ call today, 45-64 worth a sequence, 25-44 watch, under 25 low signal. The rubric tops out at 105 points
and is capped at 100, so a perfect score is not reachable by design: no public signal set is that complete.

Two details that matter more than they look:

- **Brand names match case-sensitively.** "outreach" appears in ordinary sales prose, so `Outreach` the product is
  matched the way a person writes it. A false "they use Outreach" is the failure mode this tool exists to avoid.
- **Funding headlines are filtered hard.** "Samsara raises guidance" is an earnings story, not a round. Price-target,
  guidance, dividend, rating and lawsuit headlines are excluded, and the headline has to read
  `<Company> raises/secures/lands/closes ...`. Even then the card says *open it before you use this*, because
  automatic news matching can still hit a namesake.

## What is generated, and what is not

Opening lines and follow-ups are **templates filled from the extracted signals**. There is no model API key in the
deployment, and the UI says so on every row.

Set `OPENAI_API_KEY` or `ANTHROPIC_API_KEY` in the environment and the same signals are handed to a model, with an
instruction to use only the facts on the card. If that call fails, the templates run and the row is labelled
`template (model call failed)` rather than quietly half-written.

What the tool does not do:

- It does not contact anyone, send email, or write to a CRM.
- It does not use paid enrichment, so there is no headcount, revenue or tech-stack graph. Headcount claims are
  deliberately absent: nothing public here can support them.
- Segment tags in `data/companies.json` are a hand-made judgement about which companies resemble SpikedAI's three
  segments. The signals are not hand-made; they are fetched at request time.
- The catalog is 30 companies, not a market map. It is a seed list chosen so that each entry has a public,
  machine-readable job board. A pasted list is resolved by slug against the three boards and anything that does not
  resolve is reported as unverified.

## Run it locally

```bash
node scripts/dev-server.js   # http://localhost:3000
```

No dependencies, no build step. Node 18+ for global `fetch`.

## Deploy

Push to a GitHub repo and import it on Vercel. Zero config: `api/*.js` become serverless functions, the root
`index.html`, `app.js` and `styles.css` are served statically. `vercel.json` raises the function timeout to 60s
because a cold segment build fetches ten boards and their job descriptions.

## Layout

```
index.html          the dashboard
app.js              rendering, filtering, CSV export (no framework)
styles.css
api/accounts.js     GET ?segment=<id> | POST { companies: [...] }
api/segments.js     the segment list
lib/enrich.js       board + news fetching, signal extraction
lib/score.js        the rubric
lib/openers.js      templates, and the optional model path
data/companies.json the seed catalog
scripts/dev-server.js
```

## Known weaknesses

- Greenhouse needs one request per job description, so the app reads the 8 highest-value GTM descriptions per company
  (leadership roles first). A tool mentioned only in the 30th job ad is missed. The gap note on the card says how many
  descriptions were actually read.
- News matching is headline-level. It is filtered, labelled, and linked, but it is not a fact-check.
- Scores are only as good as the rubric. The weights are one person's opinion, written down so they can be changed.
- No persistence: every build re-fetches, with a 10 minute in-memory cache per warm instance.
