# Venkatesh Jobs - Implementation Reference

## 1. Purpose

Venkatesh Jobs is a personal job-search application with three components:

1. A static Progressive Web App (PWA) dashboard.
2. A Python job-feed collector.
3. An optional Playwright-assisted application form assistant.

The system does not submit applications automatically. External company sites, portals, and Gmail are used only for user-directed actions.

## 2. Repository Layout

| Path | Responsibility |
|---|---|
| `index.html` | PWA UI, filtering, browser storage, email preparation, and application tracking |
| `job_collector.py` | Searches configured sources and generates `jobs.json` |
| `job_config.json` | Collector configuration |
| `jobs.json` | Generated, deduplicated job feed |
| `bot.py` | Human-reviewed form filling with Playwright |
| `answers.json` | User profile and reusable form answers |
| `applied_jobs.json` | Generated audit entries created by `bot.py` |
| `playwright-profile/` | Persistent Chromium browser profile |
| `sw.js` | PWA install and cache behavior |
| `manifest.webmanifest` | PWA metadata |
| `icon.svg` | PWA icon |
| `requirements.txt` | Python dependencies |
| `companies.json` | Target-company data used or maintained by the project |
| `sources/logo/` | Portal and company logo assets |
| `documents/` | Resume and supporting documents |

## 3. Runtime Architecture

```text
job_config.json
      |
      v
job_collector.py + python-jobspy
      |
      v
jobs.json
      |
      v
index.html fetch() -> filters and renders jobs

Browser localStorage
  - cj_profile
  - cj_saved_jobs
  - cj_apps

bot.py + answers.json + documents/resume.pdf
      |
      v
Persistent Chromium profile
      |
      v
Human reviews and manually submits application
```

## 4. Prerequisites

- Python 3.10 or later.
- Chromium installed for Playwright.
- A browser with support for PWA installation and `localStorage`.
- Internet access for job collection and external job sites.

Install Python dependencies:

```powershell
python -m pip install -r requirements.txt
python -m playwright install chromium
```

The dependencies are:

- `python-jobspy`
- `pandas`
- `playwright`

## 5. Configuration

### 5.1 Job Collector Configuration

`job_config.json` is the source of truth for collection behavior.

```json
{
  "locations": ["Bangalore", "Chennai", "Hyderabad"],
  "search_terms": [],
  "sources": ["indeed", "naukri", "linkedin"],
  "companies": [],
  "results_wanted": 50,
  "hours_old": 168,
  "country_indeed": "India",
  "request_delay_seconds": 2,
  "linkedin_retry_after_fallback_seconds": 60,
  "output_file": "jobs.json"
}
```

Configuration fields:

| Field | Purpose |
|---|---|
| `locations` | Locations searched in every role loop |
| `search_terms` | Regular Naukri/Indeed search phrases |
| `sources` | Enabled source names |
| `companies` | Companies highlighted as targets |
| `linkedin_search_term` | Separate LinkedIn search phrase |
| `results_wanted` | Maximum results requested per source/search/location |
| `hours_old` | Maximum job age requested from the source |
| `country_indeed` | Country passed to the scraper |
| `request_delay_seconds` | Delay after regular source collection |
| `linkedin_retry_after_fallback_seconds` | Fallback delay for LinkedIn throttling |
| `output_file` | Feed filename, resolved beside `job_collector.py` |

### 5.2 Application Assistant Configuration

`answers.json` contains:

```json
{
  "profile": {
    "full_name": "",
    "email": "",
    "phone": "",
    "resume_path": "documents/VenkateshSelvam_FullStack_Resume.pdf"
  },
  "qa": {},
  "always_ask_patterns": []
}
```

- `profile` supplies common profile fields.
- `qa` stores normalized questions and reusable answers.
- `always_ask_patterns` forces prompts for sensitive or situational fields.
- Relative resume paths are resolved from the project root.

## 6. Job Collection

### 6.1 Run

Run from any working directory:

```powershell
python D:\Venkatesh\venkatesh-jobs\job_collector.py
```

The output is always written beside the script, not the shell's current directory.

### 6.2 Collection Flow

For each configured location and regular search term:

1. Search configured non-LinkedIn sources.
2. Search Naukri separately with plain-text description fetching.
3. Extract title, company, location, salary, URL, source, and date.
4. Reject missing titles or URLs.
5. Require a `.NET`/`dotnet` description match for non-Naukri sources.
6. Reject excluded roles and retain roles matching relevance patterns or skill scoring.
7. Calculate a relevance score.
8. Mark target companies.
9. Delay between regular searches.

LinkedIn is searched once per location using `linkedin_search_term`.

LinkedIn handling:

- HTTP 403/429 is detected and recorded.
- HTTP 429 waits for `Retry-After` or the configured fallback.
- A single retry is attempted.
- The rest of the run skips LinkedIn after an additional 403/429 response.
- Unexpected failures set LinkedIn as blocked for the rest of the run.

### 6.3 Job Record Contract

Each entry in `jobs.json` has the following shape:

```json
{
  "title": "Senior .NET Developer",
  "company": "Example Company",
  "location": "Bangalore",
  "salary": "INR 2000000 - 3000000",
  "source": "naukri",
  "url": "https://example.com/jobs/123",
  "score": 42,
  "target_company": true,
  "date_posted": "2026-12-26"
}
```

The top-level feed shape is:

```json
{
  "updated_at": "2026-12-26T11:39:59+00:00",
  "total_jobs": 354,
  "jobs": []
}
```

### 6.4 Filtering and Deduplication

Role relevance is based on:

- `ROLE_PATTERN` such as `.NET`, C#, lead, architect, AI engineer, RAG, MCP, or microservices.
- A fallback skill score of at least three entries from `SKILL_KEYWORDS`.
- An exclusion pattern that rejects Java, PHP, frontend, support, QA, intern, trainee, and fresher roles.

The relevance score adds weighted keywords including lead, architect, AI, RAG, MCP, AWS, microservices, Kubernetes-related terms, and `.NET`.

Jobs are deduplicated by exact `url`. The final list is sorted by score and target-company status, with both in descending order.

## 7. PWA Dashboard

### 7.1 Hosting

The PWA is a static site and can be hosted by GitHub Pages or any static HTTP server.

For local testing:

```powershell
python -m http.server 8000
```

Open `http://localhost:8000/`.

GitHub Pages must serve `index.html`, `jobs.json`, `manifest.webmanifest`, `sw.js`, and assets from the repository root or a matching subpath.

### 7.2 Dashboard Workflows

The dashboard provides:

- Keyword, location, and source filtering.
- Source count and percentage summaries.
- Target-company highlighting.
- Saved-job storage.
- Application-status tracking.
- Application email generation.
- Gmail draft creation.
- Resume PDF viewing/downloading.
- External job portal searches.
- Automatic `jobs.json` loading.

### 7.3 Browser Storage

User data is local to the browser and origin.

| Key | Data |
|---|---|
| `cj_profile` | Name, email, phone, target role, experience, location |
| `cj_saved_jobs` | Saved job objects |
| `cj_apps` | Application tracker entries |

Data shapes:

```json
{
  "name": "Candidate",
  "email": "candidate@example.com",
  "phone": "+91...",
  "role": "Principal .NET Engineer",
  "experience": "15",
  "location": "Bangalore"
}
```

```json
{
  "company": "Example Company",
  "job": "Senior .NET Developer",
  "status": "Applied",
  "url": "https://example.com/jobs/123",
  "date": "12/26/2026"
}
```

Malformed local-storage JSON is handled with a fallback value. Clearing browser data removes saved jobs and application records.

### 7.4 Job Feed Loading

`loadJobs()` requests:

```text
./jobs.json?updated=<timestamp>
```

with `cache: "no-store"`. The dashboard:

1. Reads `updated_at`, `total_jobs`, and `jobs`.
2. Refreshes source filters and summaries.
3. Renders matching jobs.
4. Falls back to an unavailable-feed message if loading fails.

The dashboard should treat `salary` values containing `nan` as undisclosed.

### 7.5 Application Actions

The dashboard does not submit applications.

- **Apply on company site** opens a validated HTTP/HTTPS URL in a new tab and optionally saves the job.
- **Save job** adds the feed entry to `cj_saved_jobs`.
- **Prepare application** creates editable email text from the profile and selected job.
- **Open Gmail draft** opens Gmail with encoded subject and body parameters.
- **Mark Applied** creates a tracker entry only after the user confirms the action.

`safeUrl()` permits only `http:` and `https:` URLs before opening a job or saving a tracker URL.

### 7.6 PWA Cache

`sw.js` uses cache name `venkatesh-jobs-v1` and pre-caches:

- `/`
- `index.html`
- `manifest.webmanifest`
- `icon.svg`

Fetch handling serves cached responses first and then performs a network fetch. Increment `CACHE` whenever cached assets require invalidation. Consider excluding `jobs.json` and external data from a stale-first strategy when future caching behavior requires current feeds.

## 8. Interactive Application Assistant

### 8.1 Run

Interactive prompt:

```powershell
python bot.py
```

Direct URL:

```powershell
python bot.py "https://example.com/application"
```

With no URL, pressing Enter uses the latest tab in the persistent browser profile. A blank profile opens a blank tab.

### 8.2 Browser and Form Discovery

The bot:

- Launches a visible Chromium persistent context.
- Uses `playwright-profile/` for cookies and sign-in state.
- Searches `input`, `textarea`, and `select` controls.
- Ignores hidden, submit, button, reset, and image inputs.
- Groups radio buttons by fieldset/name or form/name.
- Reads labels from labels, ARIA attributes, legends, placeholders, and names.
- Highlights the active control in orange.

The bot does not use a CAPTCHA resolver or submit applications.

### 8.3 Answer Priority

For each field:

1. Use a stored Q&A match unless the question matches an always-ask pattern.
2. Use a supported profile field:
   - resume/CV -> `profile.resume_path`
   - email/e-mail -> `profile.email`
   - phone/mobile/telephone -> `profile.phone`
   - name/full name/candidate name -> `profile.full_name`
3. Prompt the user for unknown fields.

Commands:

| Input | Behavior |
|---|---|
| answer | Fill the field |
| `skip` | Leave the field blank or clear checkbox/radio state |
| `q` | Stop the current filling run |

For checkboxes, yes/true/1 checks the control and no/false/0 clears it. Select and radio values are matched exactly first and partially matched second.

### 8.4 Re-scan and Navigation Menu

After fields are processed:

- `n` finds and clicks a visible Next, Continue, Save & Continue, or Save and Continue control.
- `p` pauses, asks for a status, and appends an audit entry.
- `r` re-scans the current page.
- `q` closes the browser context.

### 8.5 Audit Log

Pause mode writes `applied_jobs.json`:

```json
[
  {
    "url": "https://example.com/application",
    "status": "applied",
    "timestamp": "2026-12-26T11:39:59+00:00"
  }
]
```

The default status is `applied`. The log is a user-created audit record and must not be interpreted as proof of a successful submission.

## 9. Security and Privacy

- Do not commit credentials, authentication cookies, OTP data, or private form answers.
- `playwright-profile/` contains browser state and should not be committed.
- The application does not collect passwords or OTPs.
- External forms are filled only through a locally launched persistent browser.
- Final submission remains manual.
- Automated account actions require platform-approved APIs or partner integrations.
- Use HTTPS for hosted PWA deployments.

## 10. Deployment

1. Generate the latest feed:

   ```powershell
   python job_collector.py
   ```

2. Verify `jobs.json` exists and contains valid JSON.
3. Publish the static project files through GitHub Pages or a static server.
4. Open the site in Safari or another supported browser.
5. Install as a PWA using the browser's Add to Home Screen action.

Update service-worker cache assets after deployment when browser caches do not invalidate changed files.

## 11. Validation Checklist

### Collector

- Run with `SOURCES` including zero or more enabled sources.
- Confirm that only relevant roles are included.
- Confirm exact job URLs are deduplicated.
- Confirm LinkedIn 403/429 behavior stops repeated LinkedIn calls.
- Verify `jobs.json` contains valid UTF-8 JSON and an ISO UTC timestamp.
- Verify the output remains beside `job_collector.py`.

### Dashboard

- Confirm `jobs.json` loads over HTTP/HTTPS.
- Confirm source, location, and keyword filters update counts and cards.
- Confirm saved jobs survive a browser reload.
- Confirm tracker entries and profile data are origin-local.
- Confirm application email text is reviewable before sending.
- Confirm opening an external URL does not mark a job Applied.

### Assistant

- Confirm profile and resume paths resolve correctly.
- Confirm unknown fields prompt for input.
- Confirm radio and select options match human-readable labels.
- Confirm skip leaves fields unchanged.
- Confirm audit logging is appended atomically.
- Confirm no submission occurs automatically.

## 12. Known Limitations

- LinkedIn may return HTTP 429 or 403 and block collection.
- Network/DNS/proxy failures can reduce source coverage.
- Naukri Gulf is not collected by the current JobSpy integration.
- Custom ARIA comboboxes may require site-specific handling.
- Dynamic or multi-step forms can require manual rescan/navigation.
- Browser storage is not synchronized across devices.
- PWA cache behavior can serve stale assets until the service worker cache is changed.
- Job-feed freshness depends on running `job_collector.py` manually or through an external scheduled process.
- The project does not automatically apply, submit, or prove submission.

## 13. Extension Points

### Add a Job Source

1. Add the source name to `job_config.json`.
2. Update `SOURCES` and `NON_LINKEDIN_SOURCES` handling in `job_collector.py`.
3. Add source-specific scraping arguments if required.
4. Normalize source names and URLs.
5. Add a source logo to `SOURCE_LOGOS` and `sources/logo/`.
6. Add source-specific tests or a small fixture-based validation run.

### Add a Target Company

Add the company name to `job_config.json` and keep the name substring-specific enough to match portal company names without excessive false positives.

### Add an Application Field

Update `profile_answer()` in `bot.py` and the matching key in `answers.json.profile`.

### Add a PWA Stored Preference

1. Add a key and default in `index.html`.
2. Use `readStore()` and `writeStore()`.
3. Update profile UI and save/load functions.
4. Document the storage key in this reference.
