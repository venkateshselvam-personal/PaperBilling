const assert = require("node:assert/strict");
const test = require("node:test");

async function loadBilling() {
  return import("../static/billing.mjs");
}

test("monthly billing preserves leap days, skips, schedules, and price precedence", async () => {
  const { generateMonthlyBill } = await loadBilling();
  const customers = [{
    id: "C001",
    name: "வெங்கடேஷ்",
    subscriptions: ["P001", "P004"],
    skip_dates: ["2024-02-10"],
  }];
  const publications = [
    {
      id: "P001",
      name: "தினத்தந்தி",
      type: "newspaper",
      default_price: 8,
      weekday_prices: { Sunday: 10 },
      special_prices: { "2024-02-25": 12 },
    },
    {
      id: "P004",
      name: "வார இதழ்",
      type: "book",
      default_price: 20,
      delivery_weekdays: ["Sunday"],
    },
  ];

  const bill = generateMonthlyBill(customers, publications, "2024-02");
  assert.equal(bill.customers[0].items[0].delivered_days, 28);
  assert.equal(bill.customers[0].items[0].amount, "234.00");
  assert.equal(bill.customers[0].items[1].amount, "80.00");
  assert.equal(bill.customers[0].total, "314.00");
  assert.equal(
    bill.customers[0].items[0].rate_and_delivery.find((entry) => entry.date === "2024-02-25").price,
    "12.00",
  );
  assert.equal(
    bill.customers[0].items[1].rate_and_delivery.every((entry) => new Date(`${entry.date}T00:00:00Z`).getUTCDay() === 0),
    true,
  );
});

test("monthly billing uses exact paise and additional delivery dates", async () => {
  const { generateMonthlyBill } = await loadBilling();
  const bill = generateMonthlyBill(
    [{ id: "C001", name: "Customer", subscriptions: ["P001"], skip_dates: [] }],
    [{
      id: "P001",
      name: "Book",
      type: "book",
      default_price: 0.1,
      delivery_weekdays: [],
      delivery_dates: ["2024-02-01", "2024-02-29"],
    }],
    "2024-02",
  );

  assert.equal(bill.customers[0].items[0].delivered_days, 2);
  assert.equal(bill.customers[0].items[0].amount, "0.20");
  assert.deepEqual(
    bill.customers[0].items[0].rate_and_delivery.map((entry) => entry.date),
    ["2024-02-01", "2024-02-29"],
  );
});

test("monthly delivery charge is added per customer without changing older zero-charge data", async () => {
  const { generateMonthlyBill } = await loadBilling();
  const publications = [{
    id: "P001",
    name: "Paper",
    type: "newspaper",
    default_price: 1,
  }];
  const bill = generateMonthlyBill(
    [
      { id: "C001", name: "Charged", delivery_charge: 35.5, subscriptions: [], skip_dates: [] },
      { id: "C002", name: "Legacy", subscriptions: [], skip_dates: [] },
    ],
    publications,
    "2024-02",
  );

  assert.equal(bill.customers[0].delivery_charge, "35.50");
  assert.equal(bill.customers[0].total, "35.50");
  assert.equal(bill.customers[1].delivery_charge, "0.00");
  assert.equal(bill.customers[1].total, "0.00");
});

test("monthly billing rejects invalid months and unknown subscriptions", async () => {
  const { generateMonthlyBill } = await loadBilling();
  assert.throws(
    () => generateMonthlyBill([], [], "2024-13"),
    /YYYY-MM/,
  );
  assert.throws(
    () => generateMonthlyBill(
      [{ id: "C001", name: "Customer", subscriptions: ["P999"], skip_dates: [] }],
      [],
      "2024-02",
    ),
    /Unknown publication ID/,
  );
});
