import calendar
import argparse
import json
import sys
from datetime import date
from decimal import Decimal, InvalidOperation
from pathlib import Path


class BillingError(ValueError):
    pass


def parse_year_month(year_month):
    if not isinstance(year_month, str) or len(year_month) != 7 or year_month[4] != "-":
        raise BillingError("year_month must use YYYY-MM format")
    year_text, month_text = year_month.split("-")
    if not year_text.isascii() or not year_text.isdigit() or not month_text.isascii() or not month_text.isdigit():
        raise BillingError("year_month must use YYYY-MM format")
    year = int(year_text)
    month = int(month_text)
    if year < 1 or year > 9999 or month < 1 or month > 12:
        raise BillingError("year_month must use YYYY-MM format")
    return year, month


def parse_iso_date(value):
    if (
        not isinstance(value, str)
        or len(value) != 10
        or value[4] != "-"
        or value[7] != "-"
    ):
        raise BillingError("Dates must use YYYY-MM-DD format")
    try:
        return date.fromisoformat(value)
    except ValueError as exc:
        raise BillingError("Dates must use YYYY-MM-DD format") from exc


def validate_skip_dates(values):
    if values is None:
        return []
    if not isinstance(values, list):
        raise BillingError("skip_dates must be a list")
    parsed = []
    for value in values:
        parsed.append(parse_iso_date(value).isoformat())
    return list(dict.fromkeys(parsed))


def rupees_to_paise(value):
    if isinstance(value, bool):
        raise BillingError("Prices must be numeric")
    try:
        amount = Decimal(str(value))
    except (InvalidOperation, ValueError) as exc:
        raise BillingError("Prices must be numeric") from exc
    if not amount.is_finite():
        raise BillingError("Prices must be finite numeric values")
    if amount < 0:
        raise BillingError("Prices cannot be negative")
    paise = amount * 100
    if paise != paise.to_integral_value():
        raise BillingError("Prices may have at most two decimal places")
    return int(paise)


def paise_to_rupees(paise):
    sign = "-" if paise < 0 else ""
    paise = abs(paise)
    return f"{sign}{paise // 100}.{paise % 100:02d}"


def publication_is_scheduled(publication, delivery_date):
    iso_date = delivery_date.isoformat()
    if iso_date in publication.get("delivery_dates", []):
        return True
    delivery_weekdays = publication.get("delivery_weekdays")
    if delivery_weekdays is not None:
        return delivery_date.strftime("%A") in delivery_weekdays
    return True


def applicable_price(publication, delivery_date):
    iso_date = delivery_date.isoformat()
    special_prices = publication.get("special_prices") or {}
    if iso_date in special_prices:
        return rupees_to_paise(special_prices[iso_date])
    weekday = delivery_date.strftime("%A")
    weekday_prices = publication.get("weekday_prices") or {}
    if weekday in weekday_prices:
        return rupees_to_paise(weekday_prices[weekday])
    return rupees_to_paise(publication.get("default_price", 0))


def generate_monthly_bill(customers, publications, year_month):
    year, month = parse_year_month(year_month)
    publication_by_id = {str(item["id"]): item for item in publications}
    days_in_month = calendar.monthrange(year, month)[1]
    bill_customers = []

    for customer in customers:
        skip_dates = validate_skip_dates(customer.get("skip_dates"))
        skip_set = set(skip_dates)
        subscriptions = customer.get("subscriptions") or []
        item_totals = {}
        ledger = []

        for day_number in range(1, days_in_month + 1):
            delivery_date = date(year, month, day_number)
            iso_date = delivery_date.isoformat()
            if iso_date in skip_set:
                continue

            for publication_id in subscriptions:
                publication = publication_by_id.get(str(publication_id))
                if publication is None:
                    raise BillingError(
                        f"Unknown publication ID {publication_id} for customer {customer.get('id')}"
                    )
                if not publication_is_scheduled(publication, delivery_date):
                    continue
                paise = applicable_price(publication, delivery_date)
                item = item_totals.setdefault(
                    str(publication_id),
                    {
                        "publication_id": str(publication_id),
                        "publication_name": publication["name"],
                        "delivered_days": 0,
                        "amount_paise": 0,
                        "ledger": [],
                    },
                )
                item["delivered_days"] += 1
                item["amount_paise"] += paise
                item["ledger"].append(
                    {
                        "date": iso_date,
                        "price": paise_to_rupees(paise),
                    }
                )

        item_output = []
        for publication_id in subscriptions:
            item = item_totals.get(str(publication_id))
            if item is None:
                item = {
                    "publication_id": str(publication_id),
                    "publication_name": publication_by_id[str(publication_id)]["name"],
                    "delivered_days": 0,
                    "amount_paise": 0,
                    "ledger": [],
                }
            item_output.append(
                {
                    "publication_id": item["publication_id"],
                    "publication_name": item["publication_name"],
                    "delivered_days": item["delivered_days"],
                    "amount": paise_to_rupees(item["amount_paise"]),
                    "rate_and_delivery": item["ledger"],
                }
            )

        delivery_charge_paise = rupees_to_paise(customer.get("delivery_charge", 0))
        total_paise = sum(item["amount_paise"] for item in item_totals.values()) + delivery_charge_paise
        bill_customers.append(
            {
                "customer_id": customer["id"],
                "customer_name": customer["name"],
                "skip_dates": sorted(skip_set),
                "items": item_output,
                "delivery_charge": paise_to_rupees(delivery_charge_paise),
                "total": paise_to_rupees(total_paise),
            }
        )

    return {
        "month": year_month,
        "currency": "INR",
        "customers": bill_customers,
    }


def read_json(path):
    with Path(path).open("r", encoding="utf-8") as source:
        return json.load(source)


def write_json(path, data):
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    temporary = target.with_suffix(target.suffix + ".tmp")
    with temporary.open("w", encoding="utf-8", newline="\n") as destination:
        json.dump(data, destination, ensure_ascii=False, indent=2)
        destination.write("\n")
    temporary.replace(target)


def validate_configuration(customers, publications):
    if not isinstance(customers, list) or not isinstance(publications, list):
        raise BillingError("Customer and publication JSON files must contain arrays")

    customer_ids = set()
    for index, customer in enumerate(customers):
        if not isinstance(customer, dict):
            raise BillingError(f"Customer at index {index} must be an object")
        customer_id = customer.get("id")
        name = customer.get("name")
        if not isinstance(customer_id, str) or not customer_id:
            raise BillingError(f"Customer at index {index} must have a non-empty string ID")
        if customer_id in customer_ids:
            raise BillingError(f"Duplicate customer ID: {customer_id}")
        customer_ids.add(customer_id)
        if not isinstance(name, str) or not name.strip():
            raise BillingError(f"Customer {customer_id} must have a non-empty name")
        if "mobile" in customer and not isinstance(customer["mobile"], str):
            raise BillingError(f"Mobile number for customer {customer_id} must be a string")
        if "delivery_charge" in customer:
            rupees_to_paise(customer["delivery_charge"])
        subscriptions = customer.get("subscriptions", [])
        if not isinstance(subscriptions, list) or not all(
            isinstance(subscription, str) for subscription in subscriptions
        ):
            raise BillingError(f"Subscriptions for customer {customer_id} must be a list of IDs")
        if len(subscriptions) != len(set(subscriptions)):
            raise BillingError(f"Customer {customer_id} has duplicate subscription IDs")
        customer["skip_dates"] = validate_skip_dates(customer.get("skip_dates", []))

    publication_ids = set()
    weekdays = set(calendar.day_name)
    for index, publication in enumerate(publications):
        if not isinstance(publication, dict):
            raise BillingError(f"Publication at index {index} must be an object")
        publication_id = publication.get("id")
        name = publication.get("name")
        if not isinstance(publication_id, str) or not publication_id:
            raise BillingError(f"Publication at index {index} must have a non-empty string ID")
        if publication_id in publication_ids:
            raise BillingError(f"Duplicate publication ID: {publication_id}")
        publication_ids.add(publication_id)
        if not isinstance(name, str) or not name.strip():
            raise BillingError(f"Publication {publication_id} must have a non-empty name")
        if publication.get("type") not in ("newspaper", "book"):
            raise BillingError(f"Publication {publication_id} type must be newspaper or book")
        if "default_price" not in publication:
            raise BillingError(f"Publication {publication_id} must have a default_price")
        rupees_to_paise(publication["default_price"])
        for field in ("weekday_prices", "special_prices"):
            prices = publication.get(field, {})
            if prices is None:
                prices = {}
            if not isinstance(prices, dict):
                raise BillingError(f"{field} for publication {publication_id} must be an object")
            for key, price in prices.items():
                if field == "weekday_prices" and key not in weekdays:
                    raise BillingError(f"Unknown weekday in publication {publication_id}: {key}")
                if field == "special_prices":
                    parse_iso_date(key)
                rupees_to_paise(price)
        delivery_weekdays = publication.get("delivery_weekdays")
        if delivery_weekdays is not None:
            if not isinstance(delivery_weekdays, list) or not all(
                isinstance(day, str) and day in weekdays for day in delivery_weekdays
            ):
                raise BillingError(
                    f"delivery_weekdays for publication {publication_id} must contain weekday names"
                )
        delivery_dates = publication.get("delivery_dates", [])
        if not isinstance(delivery_dates, list):
            raise BillingError(f"delivery_dates for publication {publication_id} must be a list")
        for delivery_date in delivery_dates:
            parse_iso_date(delivery_date)

    for customer in customers:
        for publication_id in customer.get("subscriptions", []):
            if publication_id not in publication_ids:
                raise BillingError(
                    f"Unknown publication ID {publication_id} for customer {customer['id']}"
                )


def build_argument_parser():
    base_dir = Path(__file__).resolve().parent
    parser = argparse.ArgumentParser(
        description="Calculate and save an itemized monthly newspaper bill."
    )
    parser.add_argument("--month", required=True, help="Billing month in YYYY-MM format")
    parser.add_argument(
        "--input-bundle",
        type=Path,
        help="Combined JSON exported by the browser app",
    )
    parser.add_argument(
        "--customers",
        type=Path,
        default=None,
        help="Customer JSON file (defaults to config/customers.json)",
    )
    parser.add_argument(
        "--publications",
        type=Path,
        default=None,
        help="Publication JSON file (defaults to config/newspapers.json)",
    )
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=base_dir / "data" / "bills",
        help="Output directory (defaults to data/bills)",
    )
    parser.add_argument(
        "--overwrite",
        action="store_true",
        help="Replace an existing bill snapshot for the selected month",
    )
    return parser


def main(argv=None):
    parser = build_argument_parser()
    args = parser.parse_args(argv)
    try:
        parse_year_month(args.month)
        bill_path = args.output_dir / f"{args.month}.json"
        if bill_path.exists() and not args.overwrite:
            raise BillingError(
                f"Bill already exists: {bill_path}. Use --overwrite to replace it."
            )
        if args.input_bundle is not None:
            if args.customers is not None or args.publications is not None:
                raise BillingError("--input-bundle cannot be combined with --customers or --publications")
            bundle = read_json(args.input_bundle)
            if not isinstance(bundle, dict):
                raise BillingError("Billing input bundle must contain a JSON object")
            customers = bundle.get("customers")
            publications = bundle.get("publications")
        else:
            base_dir = Path(__file__).resolve().parent
            customers_path = args.customers or base_dir / "config" / "customers.json"
            publications_path = args.publications or base_dir / "config" / "newspapers.json"
            customers = read_json(customers_path)
            publications = read_json(publications_path)
        validate_configuration(customers, publications)
        bill = generate_monthly_bill(customers, publications, args.month)
        write_json(bill_path, bill)
    except (BillingError, OSError, UnicodeError, json.JSONDecodeError) as error:
        print(f"Billing failed: {error}", file=sys.stderr)
        return 1

    print(f"Saved monthly bill: {bill_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
