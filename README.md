# GMOUT B1: from company list to outreach drafts

An n8n workflow that does the job of an outbound research team (SDRs and lead researchers), end to end. You fill in one form. It:

1. finds new companies that match your ideal customer profile (ICP),
2. researches each one,
3. decides whether it fits your ICP and explains why,
4. picks the one person to contact, and
5. drafts the whole LinkedIn sequence for them.

You are left with the judgment calls: is the ICP right, and which drafts do you send.

Built for the **Homingo Hackathon, Edition 01, track B1: "Replace a department, not a task."**

## What it replaces

| An SDR team normally... | This workflow |
|---|---|
| Builds a list of target companies | Searches Crustdata for companies that match the ICP (size, country, what they do) and adds the new ones to the sheet, skipping companies already in it |
| Reads each company's website, looks up revenue and funding | Crawls the site, summarises the business, searches the web for revenue and funding, lists products and services |
| Qualifies against the ICP | An LLM checks every must-have and disqualifier in your ICP doc and writes back YES / NO with the reasons |
| Finds the right person to contact | Ranks the people at the company (founder > COO > growth lead, never engineering, HR or finance) and picks one |
| Reads their recent posts and checks whether they are active | Collects recent posts and marks the person active or inactive |
| Writes personalised outreach | Drafts an InMail (subject and body), a connection note and three follow-ups, written from the company research and the person's posts |

Everything lands in one Google Sheet: a **Companies** tab with research and ICP verdicts, and a **Leads** tab with one row per decision maker and their drafts.

## How it flows

```mermaid
flowchart LR
  F[Form] --> Q{New companies<br/>to find?}
  Q -- yes --> C[Crustdata company search] --> D[Drop ones already in sheet] --> S[(Companies tab)]
  Q -- no --> S
  S --> P[Pick unchecked rows] --> L{{For each company}}
  L --> W[Crawl website] --> R[Summary + revenue/funding search] --> I{ICP check}
  I -- NO --> V[Write verdict + reasons] --> L
  I -- YES --> M{Demo mode?}
  M -- synthetic --> SP[Made-up decision makers]
  M -- real --> AP[Apify LinkedIn scrapers]
  SP & AP --> DM[LLM picks the buyer] --> PO[Posts + activity] --> MSG[Draft InMail, note, 3 follow-ups] --> LT[(Leads tab)] --> L
```

## Demo mode and the data rule

The hackathon rule is "use open or synthetic data, never real people's personal data." The form's **People data** field controls this:

- **Synthetic people (default):** the three steps that would touch real people are replaced by generators:
  - decision makers
  - their posts
  - their LinkedIn activity

  Every person is fictional, every profile link is on `example.com` (a domain reserved for examples), profiles are tagged `[Synthetic demo profile]`, and their rows get `DEMO-` lead IDs. The same company always gets the same people, so reruns are stable.
- **Real LinkedIn data:** the original Apify scrapers run instead. Not used for the demo.

Companies come from Crustdata or from the sheet you provide. They are business data, not personal data. Research, the ICP check and drafting run the same way in both modes. The generators also make up people the filter must reject (a CTO, an HR manager, an engineer), so the demo still shows it choosing the right buyer.

## Setup

You need: n8n (cloud or self-hosted), a Google account, and API keys for Google Gemini ([free from AI Studio](https://aistudio.google.com/apikey)), Apify and Crustdata.

1. **Import the workflow.** In n8n: *Workflows → Import from file →* [`workflow/gmout-b1.json`](workflow/gmout-b1.json).
2. **Make the sheet.** Create a Google Sheet with two tabs, named exactly `Companies` and `Leads`. Paste the header rows from [`templates/Companies.csv`](templates/Companies.csv) and [`templates/Leads.csv`](templates/Leads.csv) into row 1 of each tab. You can start with an empty Companies tab and let Crustdata fill it, or add your own companies (at least `Lead ID`, `Name` and `Domain`).
3. **Write your ICP.** Copy [`docs/example-icp.md`](docs/example-icp.md) into a Google Doc and edit it for your business. In the **Get Growthmak ICP Information** node, replace `YOUR_ICP_DOC_ID` in the URL with your doc's ID (the part between `/d/` and `/edit` in its link).
4. **Add credentials** in n8n and select them on the nodes that show a warning:

   | Credential | Used by |
   |---|---|
   | Google Sheets (OAuth2, or a Service Account with the sheet shared to it as Editor) | every Sheets node |
   | Google Drive OAuth2 | Get Growthmak ICP Information (or share the doc as "anyone with the link" and remove the credential) |
   | Google Gemini (PaLM) API | the five Gemini model nodes |
   | Apify | Full Website Fetch, Revenue & Funding Web Search (and the LinkedIn scrapers in real mode) |
   | Header Auth for Crustdata: name `authorization`, value `Bearer <your key>` | Crustdata Company Search |

5. **Run it.** Open the form (the **On form submission** node → *Test URL*):
   - paste your sheet link
   - set **New companies to find** to `2`
   - leave **People data** on *Synthetic*

   When it finishes, the Companies tab has the research and ICP verdicts and the Leads tab has `DEMO-` rows with drafts.

### Form fields

| Field | What it does |
|---|---|
| Lead List Link | Your Google Sheet |
| New companies to find | 0 = only use companies already in the sheet; up to 50 |
| What kind of companies? | Optional description, e.g. "D2C skincare brand". Ranks Crustdata results by meaning; leave empty to just filter by size and country |
| Countries | Comma-separated; defaults to India, UAE, US, UK |
| Which companies to process | *Only companies not checked yet* (default) skips rows that already have an ICP verdict, so you don't pay twice |
| People data | *Synthetic* (default) or *Real LinkedIn data* |

## Handling the messy cases

- **Crustdata fails** (bad key, no credits, rate limit): the request retries 3 times, then the run continues with the sheet as it is.
- **Duplicate companies:** new companies are matched on normalised domain (`https://www.acme.io/home` = `acme.io`) and lead ID, and skipped if already present. Companies with no website are skipped.
- **Reruns:** only companies without an ICP verdict are processed by default.
- **Company doesn't fit:** the verdict and the exact failed criteria and disqualifiers are written to the sheet, and the loop moves on.
- **Scrapers return nothing:** these steps continue with empty output instead of failing the run.
- **No suitable person:** the filter returns `NONE` with a reason instead of contacting the wrong person.
- **Inactive person:** marked `linkedin_active = No` so you can deprioritise them.

## Tests

The tests run the workflow's own Code nodes, read straight from `workflow/gmout-b1.json`, against made-up inputs. They need Node.js only: no n8n, network or keys.

```
node tests/run_tests.js
```

They cover:
- the Crustdata request (ICP filters, caps, search vs sort)
- de-duplication and failure fallback
- row selection
- the synthetic people, posts and activity, including that their output fits the existing post-normalising node unchanged

## Publishing your own copy safely

An n8n export contains credential IDs, sheet and doc IDs, and pinned test data. Before publishing a modified version, run it through the sanitizer. It strips those, points the Sheets nodes at tabs by name, drops unconnected nodes, and refuses to write the file if anything that looks like a key, token, email or Google file ID is left.

```
python tools/sanitize.py my-export.json workflow/gmout-b1.json
```

## Stack

- **[n8n](https://n8n.io):** workflow engine (form trigger, loops, Code nodes, Google Sheets)
- **[Crustdata](https://crustdata.com) Company Search API:** company discovery (`POST /company/search`)
- **[Apify](https://apify.com):**
  - `apify/website-content-crawler` for the website crawl
  - `apify/rag-web-browser` for the revenue and funding web search
  - LinkedIn actors in real mode only
- **[Google Gemini API](https://ai.google.dev):** `gemini-3.8-flash` for all five AI steps:
  - company summary
  - revenue and funding extraction
  - ICP check
  - choosing the decision maker
  - drafting messages
- **Google Sheets / Google Docs:** the lead database and the ICP document

## Limitations

- Drafts only: nothing is sent. Sending stays a human decision.
- Crustdata's Starter tier allows 5 requests a minute; the workflow makes one search per run.
- If every row already has an ICP verdict and no new companies are found, nothing is processed.
