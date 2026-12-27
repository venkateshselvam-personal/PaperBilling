import json
import subprocess
import sys
import tempfile
import unittest
import calendar
from datetime import date
from pathlib import Path

from billing import BillingError, generate_monthly_bill, parse_year_month


PROJECT_DIR = Path(__file__).resolve().parents[1]
BILLING_SCRIPT = PROJECT_DIR / "billing.py"


class BillingTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.root = Path(self.temp_dir.name)
        self.customers_path = self.root / "customers.json"
        self.publications_path = self.root / "newspapers.json"
        self.output_dir = self.root / "bills"
        self.customers = [
            {
                "id": "C001",
                "name": "வெங்கடேஷ்",
                "mobile": "",
                "subscriptions": ["P001", "P004"],
                "skip_dates": ["2024-02-10"],
            }
        ]
        self.publications = [
            {
                "id": "P001",
                "name": "தினத்தந்தி",
                "type": "newspaper",
                "default_price": 8,
                "weekday_prices": {"Sunday": 10},
                "special_prices": {"2024-02-25": 12},
            },
            {
                "id": "P004",
                "name": "வார இதழ்",
                "type": "book",
                "default_price": 20,
                "delivery_weekdays": ["Sunday"],
                "weekday_prices": {},
                "special_prices": {},
            },
        ]
        self.write_config()

    def tearDown(self):
        self.temp_dir.cleanup()

    def write_config(self):
        self.customers_path.write_text(
            json.dumps(self.customers, ensure_ascii=False),
            encoding="utf-8",
        )
        self.publications_path.write_text(
            json.dumps(self.publications, ensure_ascii=False),
            encoding="utf-8",
        )

    def run_cli(self, month="2024-02", *extra):
        return subprocess.run(
            [
                sys.executable,
                str(BILLING_SCRIPT),
                "--month",
                month,
                "--customers",
                str(self.customers_path),
                "--publications",
                str(self.publications_path),
                "--output-dir",
                str(self.output_dir),
                *extra,
            ],
            capture_output=True,
            text=True,
            encoding="utf-8",
            check=False,
        )

    def run_bundle_cli(self, month="2024-02", *extra):
        bundle_path = self.root / "billing-bundle.json"
        bundle_path.write_text(
            json.dumps(
                {
                    "schema_version": 1,
                    "customers": self.customers,
                    "publications": self.publications,
                },
                ensure_ascii=False,
            ),
            encoding="utf-8",
        )
        return subprocess.run(
            [
                sys.executable,
                str(BILLING_SCRIPT),
                "--month",
                month,
                "--input-bundle",
                str(bundle_path),
                "--output-dir",
                str(self.output_dir),
                *extra,
            ],
            capture_output=True,
            text=True,
            encoding="utf-8",
            check=False,
        )

    def test_cli_writes_utf8_bill_snapshot(self):
        result = self.run_cli()
        self.assertEqual(result.returncode, 0, result.stderr)
        saved = (self.output_dir / "2024-02.json").read_text(encoding="utf-8")
        self.assertIn("வெங்கடேஷ்", saved)
        self.assertIn("தினத்தந்தி", saved)
        bill = json.loads(saved)
        self.assertEqual(bill["month"], "2024-02")
        self.assertEqual(bill["customers"][0]["customer_name"], "வெங்கடேஷ்")
        self.assertIn("rate_and_delivery", bill["customers"][0]["items"][0])

    def test_cli_accepts_browser_exported_bundle(self):
        result = self.run_bundle_cli()
        self.assertEqual(result.returncode, 0, result.stderr)
        saved = json.loads((self.output_dir / "2024-02.json").read_text(encoding="utf-8"))
        self.assertEqual(saved["customers"][0]["customer_name"], "வெங்கடேஷ்")

    def test_bundle_and_separate_config_arguments_cannot_be_combined(self):
        result = self.run_bundle_cli("2024-02", "--customers", str(self.customers_path))
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("cannot be combined", result.stderr)

    def test_cli_will_not_overwrite_without_explicit_flag(self):
        first = self.run_cli()
        self.assertEqual(first.returncode, 0, first.stderr)
        second = self.run_cli()
        self.assertNotEqual(second.returncode, 0)
        self.assertIn("--overwrite", second.stderr)
        replacement = self.run_cli("2024-02", "--overwrite")
        self.assertEqual(replacement.returncode, 0, replacement.stderr)

    def test_cli_rejects_invalid_month(self):
        result = self.run_cli("2024-13")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("YYYY-MM", result.stderr)

    def test_skips_weekend_and_special_price_overrides_default(self):
        bill = generate_monthly_bill(self.customers, self.publications, "2024-02")
        newspaper = bill["customers"][0]["items"][0]
        ledger = {entry["date"]: entry["price"] for entry in newspaper["rate_and_delivery"]}
        self.assertNotIn("2024-02-10", ledger)
        self.assertEqual(ledger["2024-02-25"], "12.00")
        weekly_book = bill["customers"][0]["items"][1]
        self.assertTrue(all(
            date.fromisoformat(entry["date"]).weekday() == calendar.SUNDAY
            for entry in weekly_book["rate_and_delivery"]
        ))
        self.assertEqual(
            [entry["date"] for entry in weekly_book["rate_and_delivery"]],
            ["2024-02-04", "2024-02-11", "2024-02-18", "2024-02-25"],
        )

    def test_calendar_month_lengths_and_leap_year(self):
        self.assertEqual(parse_year_month("2023-02"), (2023, 2))
        self.assertEqual(calendar.monthrange(2024, 2)[1], 29)
        for month in ("2023-02", "2024-02", "2026-04", "2026-12"):
            bill = generate_monthly_bill(self.customers, self.publications, month)
            self.assertEqual(bill["month"], month)

    def test_unknown_subscription_is_an_explicit_error(self):
        customers = [{
            "id": "C001",
            "name": "Customer",
            "subscriptions": ["P999"],
            "skip_dates": [],
        }]
        with self.assertRaisesRegex(BillingError, "Unknown publication ID"):
            generate_monthly_bill(customers, self.publications, "2024-02")

    def test_customer_monthly_delivery_charge_is_included_in_total(self):
        customers = [{
            "id": "C001",
            "name": "Customer",
            "subscriptions": ["P001"],
            "skip_dates": ["2024-02-10"],
            "delivery_charge": "12.50",
        }]

        bill = generate_monthly_bill(customers, self.publications, "2024-02")
        customer_bill = bill["customers"][0]
        self.assertEqual(customer_bill["delivery_charge"], "12.50")
        self.assertEqual(customer_bill["total"], "246.50")

    def test_customer_delivery_charge_must_have_at_most_two_decimals(self):
        self.customers[0]["delivery_charge"] = 1.001
        self.write_config()
        result = self.run_cli()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("at most two decimal places", result.stderr)

    def test_cli_rejects_unknown_subscription_from_json(self):
        self.customers[0]["subscriptions"] = ["P999"]
        self.write_config()
        result = self.run_cli()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Unknown publication ID", result.stderr)

    def test_cli_rejects_duplicate_subscription_ids(self):
        self.customers[0]["subscriptions"] = ["P001", "P001"]
        self.write_config()
        result = self.run_cli()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("duplicate subscription IDs", result.stderr)

    def test_cli_rejects_prices_with_more_than_two_decimal_places(self):
        self.publications[0]["default_price"] = 8.001
        self.write_config()
        result = self.run_cli()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("at most two decimal places", result.stderr)

    def test_invalid_skip_date_is_rejected(self):
        customers = [{
            "id": "C001",
            "name": "Customer",
            "subscriptions": [],
            "skip_dates": ["20240210"],
        }]
        with self.assertRaisesRegex(BillingError, "YYYY-MM-DD"):
            generate_monthly_bill(customers, self.publications, "2024-02")


if __name__ == "__main__":
    unittest.main()
