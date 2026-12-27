# Tamil Support and GitHub Pages Billing

## Goal

Deploy PaperBilling as a static GitHub Pages app. Customer and publication
forms, search, billing calculations, and bill display run in browser JavaScript.
The app does not need a backend or Python to be used from the deployed site.

## Architecture

```text
GitHub Pages static app
      |
      +-- config/newspapers.json: public starter publication list
      +-- browser localStorage:
      |     customers, edited publications, generated bills
      +-- JavaScript billing calculator
      +-- download JSON backups and monthly bills
```

Customer and publication records are stored only in the current browser
profile. They are not written to GitHub, synchronized across devices, or
accessible to the app from another browser profile.

## Project files

```text
PaperBilling/
├── index.html
├── manifest.webmanifest
├── icon.svg
├── sw.js
├── server.js                 # optional static local preview only
├── billing.py                # optional command-line compatibility tool
├── config/
│   ├── customers.json        # private local file; never publish
│   └── newspapers.json      # public starter data used by the app
├── static/
│   ├── app.js
│   ├── billing.mjs
│   └── style.css
└── tests/
    ├── test_billing.py
    ├── test_browser_billing.js
    └── test_server.js
```

## Publish using GitHub Pages

This follows the deployment method documented by the Venkatesh Jobs app:

1. Create or use the PaperBilling GitHub repository.
2. Before adding files, verify `.gitignore` excludes
   `config/customers.json` and generated `data/bills/*.json`.
3. Do not commit customer names, phone numbers, generated bills, or exported
   backups. If customer data was already pushed to a public repository, merely
   deleting the current file does not remove it from Git history.
4. In repository **Settings → Pages**, select **Deploy from a branch**,
   branch `main`, folder `/(root)`, then save.
5. Wait for the Pages deployment and open the URL shown in repository settings.

The page uses relative asset paths so it works at a project URL such as
`https://YOUR-USERNAME.github.io/PaperBilling/`. GitHub Pages serves only
static files; the app does not call `server.js` or a JSON write API.

`server.js` is an optional static-only local preview server:

```powershell
node server.js
```

Then open `http://127.0.0.1:8765/`. It serves the UI and the public starter
publication list; it does not expose customer files or provide write APIs.

## Data, privacy, and migration

- The first visit initializes customers as an empty list and copies the
  starter publications from `config/newspapers.json` into browser storage.
- Add customers through **New Customer**; add or edit publications through
  **New Publication** and **Edit**. No JSON import is required.
- Existing `config/customers.json` records are intentionally not loaded by
  Pages. Re-enter customers in the deployed browser rather than publishing
  private customer data.
- Browser records from a previous `localhost` or `file://` version do not
  automatically transfer to the GitHub Pages origin; re-enter those records
  there as well.
- Data keys are `paperbilling_customers`, `paperbilling_publications`, and
  `paperbilling_bills`. Clearing browser site data can remove them.
- Data stays in that browser profile and does not sync to another device.
  Download the backup regularly and store it securely.
- Backup download is export-only; the app currently has no backup restore or
  JSON import screen.
- The downloaded backup and monthly bill JSON can contain names, phone
  numbers, subscriptions, and totals. Do not publish or share them publicly.
- Browser storage is not encrypted. Anyone who can use the same browser
  profile can access its stored records. Use a private device/profile.
- GitHub Pages project sites under the same `username.github.io` host share a
  browser origin; scripts served from that origin can access that origin's
  localStorage. Use a separate custom domain/origin if stronger browser-side
  isolation is required.

The `.gitignore` rules prevent untracked local customer and bill files from
being added accidentally. If either file is already tracked, remove it from
the Git index before publishing and review repository history.

## Browser workflows

### Customers and publications

Customers support Unicode-aware search, view, add, and edit. Customer IDs are
stable, and subscriptions refer to publication IDs. Publications support
newspapers and books with default, weekday, and date-specific prices and
delivery schedules. Changes save to browser localStorage immediately.

Names are rendered with DOM `textContent`, not HTML insertion.

### Monthly bills

1. Select a month and choose **Generate Bill**.
2. The JavaScript calculator applies skipped dates, delivery schedules, and
   date-specific > weekday > default price precedence, then adds that
   customer's fixed monthly delivery charge.
3. The generated bill is saved in this browser and displayed for printing.
4. Use **Download Bill JSON** to save the selected monthly snapshot.
5. Use **Download Backup JSON** to export customers, publications, and stored
   bills together.

The generated bill keeps customer/publication names and applied rates as
snapshots, so later edits do not change an already generated bill.

## JSON schemas

### Customer

```json
{
  "id": "C001",
  "name": "வெங்கடேஷ் செல்வம்",
  "mobile": "9876543210",
  "delivery_charge": 15.00,
  "subscriptions": ["P001", "P002"],
  "skip_dates": ["2026-12-10", "2026-12-11"]
}
```

`delivery_charge` is an optional fixed monthly amount in rupees, configured
separately for each customer. If omitted in older data, it defaults to zero.
The calculator adds it once to that customer's monthly total, even if there
are no publication deliveries in the month.

### Publication

```json
{
  "id": "P001",
  "name": "தினத்தந்தி",
  "type": "newspaper",
  "default_price": 8,
  "weekday_prices": {"Sunday": 10},
  "special_prices": {"2026-12-25": 12}
}
```

Prices are non-negative rupee amounts with at most two decimal places.
`delivery_weekdays`, when present, limits recurring deliveries; an empty list
means none. `delivery_dates` can add particular delivery dates. Omit
`delivery_weekdays` for daily delivery. Skipped and special-price dates use
`YYYY-MM-DD`.

## Optional Python CLI

Python is not used by the deployed app. The existing CLI remains available as
an optional local tool; export a billing bundle and run:

```powershell
python billing.py --month 2026-12 --input-bundle "C:\path\to\paperbilling-backup.json"
```

It writes `data/bills/YYYY-MM.json`. If that month already exists, pass
`--overwrite` to replace it. The CLI uses only the Python standard library.

## Validation

```powershell
node --check static/app.js
node --check static/billing.mjs
node --test tests/test_browser_billing.js
node --test tests/test_server.js
python -m unittest discover -s tests -v
```

The browser billing tests cover leap-year month lengths, skipped dates,
delivery schedules, price precedence, exact paise totals, and invalid
subscriptions/months. They also verify customer-specific monthly charges and
the zero-charge default for older records.
