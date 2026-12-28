# Signal Desk

An account-signal desk for a product you describe.

You tell it what you sell and who buys it. It builds a target list, fetches public signals for each company, scores
every account against your own definition of a good account, writes the opening line and a three-touch sequence, and
exports the lot as a CSV.

Live: https://signal-desk-tejasravi05.vercel.app

## What it does

1. **Target list** — a segment of the seed catalogue, or a list of company names you paste in.
2. **Enrichment** — open roles and the text of those job descriptions, plus recent news headlines, all public.
3. **Scoring** — a fixed rubric with visible weights. Every point is attached to one signal, and every signal carries
   the URL it was read from.
4. **Opening lines and sequence** — one line per account written from that account's own signal, then a three-touch
   sequence, then CSV export.

## Profiles: the input

A profile is the whole market definition: what you sell, who buys it, which companies you want, and which signals
mean a company is in the market for it. Nothing about the product is hardcoded anywhere else. Change the profile and
the target list, the rubric, the weights and the opening lines all change with it.

Three profiles ship with the repo, all labelled as examples in the app:

| Profile | What it is | File |
| --- | --- | --- |
| Enterprise AI assistants — copilots for knowledge work | an assistant that answers from a company's own documents | `data/profiles/ai-assistants.json` |
| Developer tooling — review before merge | a reviewer that reads the diff before it merges | `data/profiles/developer-tooling.json` |
| Cloud infrastructure — cost per request | request-level cost and capacity for a cloud estate | `data/profiles/cloud-infrastructure.json` |

All three are examples, and the app labels them that way. They exist to show the shape of a profile: the code has no
idea any of them exists, and none of them is the point of the tool.

**Write your own** in the app: *Write your own* asks for a name, one sentence on what you sell, who buys it, the
products your buyers already run, the roles that mean they are buying now, and the company sizes to target. It is
saved in the browser (localStorage), not on a server, and it is sent to the API with each build.

**Or add a file.** Drop a JSON file in `data/profiles/` following the schema below and require it in
`lib/profile.js` (`BUILT_IN`). It shows up in the profile list on next deploy.

### Profile schema

```jsonc
{
  "id": "ai-assistants",
  "name": "Enterprise AI assistants — copilots for knowledge work",
  "kind": "example",                  // "example" for shipped profiles; typed-in ones are "custom"
  "tagline": "shown under the title",
  "product": {
    "name": "Enterprise AI assistant",
    "what": "One sentence on what you do. Used in openers and in the model prompt.",
    "contrast": "What the alternative does not cover. Used as the opener when an incumbent is named.",
    "offer": "What you can send in a follow-up."
  },
  "buyer": {
    "summary": "who buys it, in words",
    "titles": ["chief information officer", "head of ai"]   // display only; matching uses signals.roles
  },
  "segments": [
    { "id": "enterprise", "name": "Enterprise", "blurb": "…", "sizes": ["enterprise"] }
  ],
  "signals": {
    "products": [
      { "name": "Microsoft Copilot", "kind": "incumbent", "caseSensitive": true },
      { "name": "Slack", "kind": "complement" },
      { "name": "ServiceNow", "kind": "system" }
    ],
    "roles": {
      "demand": ["ai engineer", "knowledge management"],        // titles that mean they are buying now
      "leadership": ["chief information officer", "head of ai"], // titles that own the budget
      "exclude": ["intern", "coordinator"]                       // titles that look senior but do not own it
    },
    "news": {
      "query": "funding OR raises OR appoints OR hires",
      "leadershipTitles": ["chief information officer", "chief executive"]
    }
  },
  "signalCopy": {
    "incumbent": { "label": "…", "why": "…", "gap": "No assistant tool named" },
    "complement": { "label": "…", "why": "…" },
    "system": { "label": "…", "why": "…", "caveat": "mention, not proof" }
  },
  "scoring": {
    "weights": { "incumbent": 22, "complement": 10, "system": 8, "leadership_role": 20,
                 "funding_news": 18, "demand_velocity": 15, "leadership_news": 12 }
  },
  "messaging": {
    "noun": "IT and AI teams",
    "demandLabel": "AI and IT roles",
    "leadership": "opener used when a leadership role is open. {what} is replaced with product.what",
    "funding": "opener used when a funding headline matches",
    "leadershipNews": "opener used when a leadership change matches",
    "fallback": "opener used when nothing else matched",
    "touch2": "day-3 follow-up. Placeholders: {hook} {offer} {account}",
    "touch3": "day-8 follow-up. Placeholders: {closer} {account}",
    "closer": "Happy to show what we do in 15 minutes."
  }
}
```

Three product `kind`s, and that is the whole vocabulary: `incumbent` (a tool your buyer already runs in or next to
your category), `complement` (a neighbouring tool that proves the workflow exists), `system` (a system of record the
work lands in). A profile can use one, two or all three; a signal that never fires simply never scores.

Names from a profile are escaped before they become patterns, so a typed-in name can never act as a regex. Job titles
and product names match on word boundaries; case sensitivity is per product and defaults to insensitive. It is on for
names that are also ordinary words: "outreach" appears in ordinary sales prose, and a false "they use Outreach" is the
exact claim this tool must not make.

## Where the data comes from

| Source | What it gives | Endpoint |
| --- | --- | --- |
| Greenhouse | open roles, job description text | `boards-api.greenhouse.io/v1/boards/<slug>/jobs` |
| Ashby | open roles, job description text | `api.ashbyhq.com/posting-api/job-board/<slug>` |
| Lever | open roles, job description text | `api.lever.co/v0/postings/<slug>?mode=json` |
| Google News RSS | funding and leadership headlines | `news.google.com/rss/search?q=...` |

All four are public and key-free. Nothing is bought, scraped behind a login, or invented.

Every signal on the page carries a link to the page it was read from. Open the job ad, search the description for the
tool name, and you should find it. If a company's board does not answer, the account says so and gets no score, rather
than a plausible-looking guess.

## The rubric

Weights live in the profile and default to the numbers below; the shape of the rubric lives in `lib/score.js` and is
meant to be argued with.

| Signal | Default points | Why it is worth points |
| --- | --- | --- |
| A tool your buyer already runs, named in a job ad (`incumbent`) | 22 | They already pay for something here. The budget line exists. |
| An open role that owns the budget (`leadership_role`) | 20 | A new leader in that seat usually re-picks the tooling in their first quarter. |
| A funding headline about the company (`funding_news`) | 18 | New money usually means bigger deals and more people in the room. |
| Hiring velocity in the roles that mean demand (`demand_velocity`) | 3-15 | Scaled from the count of matching open roles. They are adding capacity now. |
| A leadership-change headline (`leadership_news`) | 12 | The same signal as the open role, one step further along. |
| A neighbouring tool named in a job ad (`complement`) | 10 | The workflow next to yours is already a system, so the follow-up has an owner. |
| A system of record named in a job ad (`system`) | 8 | Records already have somewhere to land. |

Bands: 65+ call today, 45-64 worth a sequence, 25-44 watch, under 25 low signal. The rubric tops out at 105 points and
is capped at 100, so a perfect score is not reachable by design: no public signal set is that complete.

Two details that matter more than they look:

- **Brand names match the way a person writes them.** See the case-sensitivity note above.
- **Funding headlines are filtered hard.** "Samsara raises guidance" is an earnings story, not a round. Price-target,
  guidance, dividend, rating and lawsuit headlines are excluded, and the headline has to read
  `<Company> raises/secures/lands/closes ...`. Even then the card says *open it before you use this*, because
  automatic news matching can still hit a namesake.

## What is generated, and what is not

Opening lines and follow-ups are **templates filled from the extracted signals and the profile's own wording**. There
is no model API key in the deployment, and the UI says so on every row (`openers: template`).

Set `OPENAI_API_KEY` or `ANTHROPIC_API_KEY` in the environment and the same signals are handed to a model, with the
profile's product description and an instruction to use only the facts on the card. If that call fails, the templates
run and the row is labelled `template (model call failed)` rather than quietly half-written.

What the tool does not do:

- It does not contact anyone, send email, or write to a CRM.
- It does not use paid enrichment, so there is no headcount, revenue or tech-stack graph. Headcount claims are
  deliberately absent: nothing public here can support them.
- It does not decide your market. A profile that names no products scores on roles and news only, and the app says so
  on each card.

## The catalogue

`data/companies.json` is 30 companies, not a market map. It is a seed list chosen so that each entry has a public,
machine-readable job board. Each entry carries a size band (enterprise, mid-market, startup) that a profile's segments
filter on. That band is a rough judgement by the author, not a vendor data point, and the file says so.

A pasted list is resolved by slug against the three boards and anything that does not resolve is reported as
unverified rather than guessed.

## Run it locally

```bash
node scripts/dev-server.js   # http://localhost:3000
```

No dependencies, no build step. Node 18+ for global `fetch`.

Useful endpoints:

```bash
curl -s localhost:3000/api/profiles | head -c 400          # the saved profiles, and the catalogue sizes
curl -s 'localhost:3000/api/accounts?profile=developer-tooling&segment=mid-market'
curl -s -X POST localhost:3000/api/accounts -H 'content-type: application/json' \
  -d '{"profileId":"cloud-infrastructure","companies":["stripe","linear"]}'
```

## Deploy

Push to a GitHub repo and import it on Vercel. Zero config: `api/*.js` become serverless functions, the root
`index.html`, `app.js` and `styles.css` are served statically. `vercel.json` raises the function timeout to 60s
because a cold segment build fetches ten boards and their job descriptions.

## Layout

```
index.html            the dashboard, including the write-your-own form
app.js                rendering, profile handling, filtering, CSV export (no framework)
styles.css
api/accounts.js       GET ?profile=&segment= | POST { profile | profileId, segment?, companies? }
api/profiles.js       the saved profiles and the catalogue sizes
api/segments.js       segments for one profile (kept from the first version)
lib/profile.js        profile loading, validation and clamping for typed-in profiles
lib/enrich.js         board + news fetching, signal extraction, all driven by the profile
lib/score.js          the rubric
lib/openers.js        templates, and the optional model path
data/companies.json   the seed catalogue
data/profiles/*.json  the saved profiles
scripts/dev-server.js
```

## Known weaknesses

- Greenhouse needs one request per job description, so the app reads the 8 highest-value matching descriptions per
  company (leadership roles first). A tool mentioned only in the 30th job ad is missed. The gap note on the card says
  how many descriptions were actually read.
- News matching is headline-level. It is filtered, labelled, and linked, but it is not a fact-check.
- Scores are only as good as the rubric and the profile. The weights are one person's opinion, written down so they
  can be changed.
- A typed-in profile lives in one browser's localStorage. It is not shared, not synced, and gone if that browser's
  storage is cleared. Exporting a profile as JSON is not built yet; copy the object from localStorage if you need it.
- The size bands in the catalogue are judgements, so a segment is a rough slice, not a clean list.
- No persistence: every build re-fetches, with a 10 minute in-memory cache per warm instance, keyed by profile and
  company.
