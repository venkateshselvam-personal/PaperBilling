const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const STORAGE_KEYS = {
  customers: "paperbilling_customers",
  publications: "paperbilling_publications",
  bills: "paperbilling_bills",
};
const status = document.querySelector("#app-status");
let customers = [];
let publications = [];
let bills = {};
let configurationStorageAvailable = false;
let billStorageAvailable = false;
let billIsLoaded = false;
let currentBill = null;

function setStatus(message) {
  status.textContent = message;
}

function element(tag, text, className = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function matchesSearch(value, query) {
  return String(value || "").normalize("NFC").toLocaleLowerCase()
    .includes(String(query || "").normalize("NFC").toLocaleLowerCase());
}

function parseCsv(value) {
  return value.split(",").map((part) => part.trim()).filter(Boolean);
}

function isValidIsoDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  if (Number(value.slice(0, 4)) < 1) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function parsePrice(value, label) {
  const text = String(value).trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) {
    throw new Error(`${label} must be a non-negative amount with at most two decimal places.`);
  }
  const amount = Number(text);
  if (!Number.isFinite(amount)) throw new Error(`${label} must be a valid amount.`);
  return amount;
}

function parsePriceMap(text, label, keysAreDates = false) {
  let prices;
  try {
    prices = JSON.parse(text || "{}");
  } catch (error) {
    throw new Error(`${label} must be valid JSON: ${error.message}`);
  }
  if (!prices || Array.isArray(prices) || typeof prices !== "object") {
    throw new Error(`${label} must be a JSON object.`);
  }
  for (const [key, value] of Object.entries(prices)) {
    if (keysAreDates && !isValidIsoDate(key)) {
      throw new Error(`${label} contains an invalid date: ${key}`);
    }
    prices[key] = parsePrice(value, `${label} value for ${key}`);
  }
  return prices;
}

function validateCustomers(data, publicationIds = null) {
  if (!Array.isArray(data)) throw new Error("Customer JSON must contain an array.");
  const ids = new Set();
  data.forEach((customer, index) => {
    if (!customer || typeof customer !== "object" || Array.isArray(customer)) {
      throw new Error(`Customer at index ${index} must be an object.`);
    }
    if (typeof customer.id !== "string" || !customer.id || ids.has(customer.id)) {
      throw new Error(`Customer at index ${index} has a missing or duplicate ID.`);
    }
    if (typeof customer.name !== "string" || !customer.name.trim() || customer.name.length > 200) {
      throw new Error(`Customer ${customer.id} must have a name of 200 characters or fewer.`);
    }
    if ("mobile" in customer && typeof customer.mobile !== "string") {
      throw new Error(`Mobile number for ${customer.id} must be a string.`);
    }
    if ("delivery_charge" in customer) {
      parsePrice(customer.delivery_charge, `Monthly delivery charge for ${customer.id}`);
    }
    const subscriptions = customer.subscriptions === undefined ? [] : customer.subscriptions;
    const skips = customer.skip_dates === undefined ? [] : customer.skip_dates;
    if (!Array.isArray(subscriptions) || !subscriptions.every((id) => typeof id === "string")) {
      throw new Error(`Subscriptions for ${customer.id} must be an array of publication IDs.`);
    }
    if (new Set(subscriptions).size !== subscriptions.length) {
      throw new Error(`Customer ${customer.id} has duplicate subscription IDs.`);
    }
    if (!Array.isArray(skips) || !skips.every(isValidIsoDate)) {
      throw new Error(`Skipped dates for ${customer.id} must use YYYY-MM-DD format.`);
    }
    if (publicationIds) {
      const unknown = subscriptions.find((id) => !publicationIds.has(id));
      if (unknown) throw new Error(`Customer ${customer.id} has unknown publication ID ${unknown}.`);
    }
    ids.add(customer.id);
  });
  return data;
}

function validatePublications(data) {
  if (!Array.isArray(data)) throw new Error("Publication JSON must contain an array.");
  const ids = new Set();
  data.forEach((publication, index) => {
    if (!publication || typeof publication !== "object" || Array.isArray(publication)) {
      throw new Error(`Publication at index ${index} must be an object.`);
    }
    if (typeof publication.id !== "string" || !publication.id || ids.has(publication.id)) {
      throw new Error(`Publication at index ${index} has a missing or duplicate ID.`);
    }
    if (typeof publication.name !== "string" || !publication.name.trim() || publication.name.length > 200) {
      throw new Error(`Publication ${publication.id} must have a name of 200 characters or fewer.`);
    }
    if (!["newspaper", "book"].includes(publication.type)) {
      throw new Error(`Publication ${publication.id} type must be newspaper or book.`);
    }
    parsePrice(publication.default_price, `Default price for ${publication.id}`);
    ["weekday_prices", "special_prices"].forEach((field) => {
      const value = publication[field];
      const prices = value === undefined || value === null ? {} : value;
      if (Array.isArray(prices) || typeof prices !== "object") {
        throw new Error(`${field} for publication ${publication.id} must be an object.`);
      }
      const parsed = parsePriceMap(JSON.stringify(prices), `${field} for ${publication.id}`, field === "special_prices");
      if (field === "weekday_prices") {
        const unknownDay = Object.keys(parsed).find((day) => !DAYS.includes(day));
        if (unknownDay) throw new Error(`Unknown weekday for ${publication.id}: ${unknownDay}.`);
      }
    });
    if (publication.delivery_weekdays !== undefined && (
      !Array.isArray(publication.delivery_weekdays)
      || !publication.delivery_weekdays.every((day) => DAYS.includes(day))
    )) {
      throw new Error(`Delivery weekdays for ${publication.id} must be weekday names.`);
    }
    if (publication.delivery_dates !== undefined && (
      !Array.isArray(publication.delivery_dates)
      || !publication.delivery_dates.every(isValidIsoDate)
    )) {
      throw new Error(`Delivery dates for ${publication.id} must use YYYY-MM-DD format.`);
    }
    ids.add(publication.id);
  });
  return data;
}

function validateBill(bill) {
  if (
    !bill
    || typeof bill !== "object"
    || Array.isArray(bill)
    || !/^\d{4}-(0[1-9]|1[0-2])$/.test(bill.month)
    || !Array.isArray(bill.customers)
    || !bill.customers.every((customer) => (
      customer
      && typeof customer.customer_id === "string"
      && typeof customer.customer_name === "string"
      && typeof customer.total === "string"
      && (
        customer.delivery_charge === undefined
        || (typeof customer.delivery_charge === "string" && /^\d+(?:\.\d{2})$/.test(customer.delivery_charge))
      )
      && Array.isArray(customer.items)
      && Array.isArray(customer.skip_dates)
      && customer.skip_dates.every(isValidIsoDate)
      && customer.items.every((item) => (
        item
        && typeof item.publication_id === "string"
        && typeof item.publication_name === "string"
        && typeof item.amount === "string"
        && Number.isInteger(item.delivered_days)
      ))
    ))
  ) {
    throw new Error("Bill JSON does not have the expected monthly bill format.");
  }
  return bill;
}

function saveStoredValue(key, value, available) {
  if (!available) throw new Error("Browser storage is unavailable.");
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (error) {
    throw new Error(`Could not save browser data: ${error.message}`);
  }
}

async function initializeConfiguration() {
  try {
    const storedCustomers = localStorage.getItem(STORAGE_KEYS.customers);
    const storedPublications = localStorage.getItem(STORAGE_KEYS.publications);
    customers = validateCustomers(storedCustomers === null ? [] : JSON.parse(storedCustomers));
    let publicationSeedWarning = "";
    let savePublicationSeed = false;
    if (storedPublications === null) {
      try {
        const response = await fetch("./config/newspapers.json");
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        publications = validatePublications(await response.json());
        savePublicationSeed = true;
      } catch (error) {
        publications = [];
        publicationSeedWarning = ` Default publications could not be loaded (${error.message}); add publications to continue.`;
      }
    } else {
      publications = validatePublications(JSON.parse(storedPublications));
    }
    validateCustomers(customers, new Set(publications.map((publication) => publication.id)));
    if (savePublicationSeed) {
      localStorage.setItem(STORAGE_KEYS.publications, JSON.stringify(publications));
    }
    configurationStorageAvailable = true;
    renderCustomers();
    renderPublications();
    renderSubscriptions();
    setStatus(`Customer and publication records are saved in this browser only; they do not sync to other devices.${publicationSeedWarning}`);
  } catch (error) {
    configurationStorageAvailable = false;
    setStatus(`Could not load browser data: ${error.message}`);
  }
}

function initializeBills() {
  try {
    const stored = localStorage.getItem(STORAGE_KEYS.bills);
    bills = stored === null ? {} : JSON.parse(stored);
    if (!bills || typeof bills !== "object" || Array.isArray(bills)) {
      throw new Error("Saved browser bills must be a JSON object.");
    }
    Object.entries(bills).forEach(([month, bill]) => {
      validateBill(bill);
      if (bill.month !== month) throw new Error(`Stored bill key does not match its month: ${month}.`);
    });
    billStorageAvailable = true;
  } catch (error) {
    billStorageAvailable = false;
    setStatus(`Could not load saved bill snapshots: ${error.message}`);
  }
}

function nextId(records, prefix) {
  let highest = 0;
  records.forEach((record) => {
    const match = new RegExp(`^${prefix}(\\d+)$`).exec(String(record.id || ""));
    if (match) highest = Math.max(highest, Number(match[1]));
  });
  return `${prefix}${String(highest + 1).padStart(3, "0")}`;
}

function publicationLabel(id) {
  const publication = publications.find((item) => item.id === id);
  return publication ? `${publication.id}: ${publication.name}` : id;
}

function renderSubscriptions(selectedIds = []) {
  const container = document.querySelector("#customer-subscription-options");
  container.replaceChildren();
  const selected = new Set(selectedIds);
  if (publications.length === 0) {
    container.append(element("p", "Add a publication before assigning subscriptions."));
    return;
  }
  publications.forEach((publication) => {
    const label = document.createElement("label");
    label.className = "subscription-option";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.name = "subscription";
    input.value = publication.id;
    input.checked = selected.has(publication.id);
    label.append(input, element("span", `${publication.id}: ${publication.name}`));
    container.append(label);
  });
}

function renderCustomers(query = document.querySelector("#customer-search").value) {
  const list = document.querySelector("#customer-list");
  list.replaceChildren();
  const matches = customers.filter((customer) => matchesSearch(customer.name, query));
  if (matches.length === 0) {
    list.append(element("p", query ? "No matching customers." : "No customers yet. Add a customer to get started.", "empty-state"));
    return;
  }
  matches.forEach((customer) => {
    const card = document.createElement("article");
    card.className = "view-card";
    const subscriptions = (customer.subscriptions || []).map(publicationLabel);
    const detailText = `Mobile: ${customer.mobile || "-"} | Delivery: ₹${Number(customer.delivery_charge || 0).toFixed(2)}/month | Subscriptions: ${subscriptions.join(", ") || "-"}`;
    const actions = document.createElement("div");
    actions.className = "card-actions";
    const view = element("button", "View");
    view.type = "button";
    view.addEventListener("click", () => {
      const panel = document.querySelector("#customer-detail");
      panel.replaceChildren(
        element("strong", `${customer.id}: ${customer.name}`),
        element("div", `Mobile: ${customer.mobile || "-"}`),
        element("div", `Monthly delivery charge: ₹${Number(customer.delivery_charge || 0).toFixed(2)}`),
        element("div", `Subscriptions: ${subscriptions.join(", ") || "-"}`),
        element("div", `Skipped dates: ${(customer.skip_dates || []).join(", ") || "-"}`)
      );
      panel.hidden = false;
    });
    const edit = element("button", "Edit");
    edit.type = "button";
    edit.addEventListener("click", () => openCustomerForm(customer));
    actions.append(view, edit);
    card.append(element("strong", `${customer.id}: ${customer.name}`, "card-title"));
    card.append(element("div", detailText, "card-detail"), actions);
    list.append(card);
  });
}

function openCustomerForm(customer = null) {
  if (customer && (customer.subscriptions || []).length > 0 && publications.length === 0) {
    setStatus("Add publications before editing this customer’s subscriptions.");
    return;
  }
  const form = document.querySelector("#customer-form");
  form.reset();
  form.querySelector("[name=id]").value = customer ? customer.id : "";
  document.querySelector("#customer-form-title").textContent = customer ? "Edit Customer" : "Add Customer";
  document.querySelector("#customer-name").value = customer ? customer.name : "";
  document.querySelector("#customer-mobile").value = customer ? (customer.mobile || "") : "";
  document.querySelector("#customer-delivery-charge").value = customer
    ? (customer.delivery_charge ?? 0)
    : "0";
  document.querySelector("#customer-skips").value = customer ? (customer.skip_dates || []).join(", ") : "";
  renderSubscriptions(customer ? (customer.subscriptions || []) : []);
  document.querySelector("#customer-detail").hidden = true;
  form.hidden = false;
  document.querySelector("#customer-name").focus();
}

async function saveCustomer(event) {
  event.preventDefault();
  try {
    const form = event.currentTarget;
    const id = form.querySelector("[name=id]").value;
    const name = document.querySelector("#customer-name").value.trim();
    if (!name || name.length > 200) throw new Error("Customer name is required and must be 200 characters or fewer.");
    const subscriptions = Array.from(
      document.querySelectorAll("#customer-subscription-options input:checked"),
      (input) => input.value
    );
    const publicationIds = new Set(publications.map((publication) => publication.id));
    const unknown = subscriptions.find((subscription) => !publicationIds.has(subscription));
    if (unknown) throw new Error(`Unknown publication ID: ${unknown}`);
    const skips = parseCsv(document.querySelector("#customer-skips").value);
    const invalidSkip = skips.find((value) => !isValidIsoDate(value));
    if (invalidSkip) throw new Error(`Skipped date must use YYYY-MM-DD format: ${invalidSkip}`);
    const customer = {
      id: id || nextId(customers, "C"),
      name,
      mobile: document.querySelector("#customer-mobile").value.trim(),
      delivery_charge: parsePrice(
        document.querySelector("#customer-delivery-charge").value,
        "Monthly delivery charge",
      ),
      subscriptions,
      skip_dates: Array.from(new Set(skips)),
    };
    const updated = customers.slice();
    const index = updated.findIndex((item) => item.id === customer.id);
    if (index === -1) updated.push(customer);
    else updated[index] = customer;
    validateCustomers(updated, publicationIds);
    saveStoredValue(STORAGE_KEYS.customers, updated, configurationStorageAvailable);
    customers = updated;
    form.hidden = true;
    document.querySelector("#customer-detail").hidden = true;
    renderCustomers();
    setStatus(`Saved ${customer.name} in this browser.`);
  } catch (error) {
    setStatus(error.message);
  }
}

function renderPublications(query = document.querySelector("#publication-search").value) {
  const list = document.querySelector("#publication-list");
  list.replaceChildren();
  const matches = publications.filter((item) => matchesSearch(item.name, query));
  if (matches.length === 0) {
    list.append(element("p", query ? "No matching publications." : "No publications yet. Add a publication to get started.", "empty-state"));
    return;
  }
  matches.forEach((publication) => {
    const card = document.createElement("article");
    card.className = "view-card";
    const detail = element("div", `${publication.type} | ₹${publication.default_price}`, "card-detail");
    const actions = document.createElement("div");
    actions.className = "card-actions";
    const view = element("button", "View");
    view.type = "button";
    view.addEventListener("click", () => {
      const panel = document.querySelector("#publication-detail");
      panel.replaceChildren(
        element("strong", `${publication.id}: ${publication.name}`),
        element("div", `Type: ${publication.type}`),
        element("div", `Default price: ₹${publication.default_price}`),
        element("div", `Delivery weekdays: ${publication.delivery_weekdays === undefined
          ? "Every day"
          : (publication.delivery_weekdays.join(", ") || "No recurring weekdays")}`),
        element("div", `Additional delivery dates: ${(publication.delivery_dates || []).join(", ") || "-"}`),
        element("div", `Weekday prices: ${JSON.stringify(publication.weekday_prices || {})}`),
        element("div", `Date-specific prices: ${JSON.stringify(publication.special_prices || {})}`)
      );
      panel.hidden = false;
    });
    const edit = element("button", "Edit");
    edit.type = "button";
    edit.addEventListener("click", () => openPublicationForm(publication));
    actions.append(view, edit);
    card.append(element("strong", `${publication.id}: ${publication.name}`, "card-title"), detail, actions);
    list.append(card);
  });
}

function openPublicationForm(publication = null) {
  const form = document.querySelector("#publication-form");
  form.reset();
  form.querySelector("[name=id]").value = publication ? publication.id : "";
  document.querySelector("#publication-form-title").textContent = publication ? "Edit Publication" : "Add Publication";
  document.querySelector("#publication-name").value = publication ? publication.name : "";
  document.querySelector("#publication-type").value = publication ? publication.type : "newspaper";
  document.querySelector("#publication-price").value = publication ? publication.default_price : "0";
  document.querySelector("#delivery-mode").value = !publication || publication.delivery_weekdays === undefined
    ? "daily"
    : (publication.delivery_weekdays.length === 0 ? "none" : "weekdays");
  document.querySelector("#delivery-weekdays").value = publication ? (publication.delivery_weekdays || []).join(", ") : "";
  document.querySelector("#delivery-weekdays").disabled = document.querySelector("#delivery-mode").value !== "weekdays";
  document.querySelector("#delivery-dates").value = publication ? (publication.delivery_dates || []).join(", ") : "";
  document.querySelector("#weekday-prices").value = JSON.stringify(publication ? (publication.weekday_prices || {}) : {}, null, 2);
  document.querySelector("#special-prices").value = JSON.stringify(publication ? (publication.special_prices || {}) : {}, null, 2);
  document.querySelector("#publication-detail").hidden = true;
  form.hidden = false;
  document.querySelector("#publication-name").focus();
}

async function savePublication(event) {
  event.preventDefault();
  try {
    const form = event.currentTarget;
    const id = form.querySelector("[name=id]").value;
    const name = document.querySelector("#publication-name").value.trim();
    if (!name || name.length > 200) throw new Error("Publication name is required and must be 200 characters or fewer.");
    const weekdays = parseCsv(document.querySelector("#delivery-weekdays").value);
    const invalidWeekday = weekdays.find((day) => !DAYS.includes(day));
    if (invalidWeekday) throw new Error(`Unknown weekday: ${invalidWeekday}`);
    const deliveryDates = parseCsv(document.querySelector("#delivery-dates").value);
    const invalidDeliveryDate = deliveryDates.find((value) => !isValidIsoDate(value));
    if (invalidDeliveryDate) throw new Error(`Delivery date must use YYYY-MM-DD format: ${invalidDeliveryDate}`);
    const publication = {
      id: id || nextId(publications, "P"),
      name,
      type: document.querySelector("#publication-type").value,
      default_price: parsePrice(document.querySelector("#publication-price").value, "Default price"),
      weekday_prices: parsePriceMap(document.querySelector("#weekday-prices").value, "Weekday prices"),
      special_prices: parsePriceMap(document.querySelector("#special-prices").value, "Date-specific prices", true),
    };
    const mode = document.querySelector("#delivery-mode").value;
    if (mode === "weekdays") {
      if (weekdays.length === 0) throw new Error("Choose at least one delivery weekday.");
      publication.delivery_weekdays = weekdays;
    } else if (mode === "none") {
      publication.delivery_weekdays = [];
    }
    if (deliveryDates.length > 0) publication.delivery_dates = Array.from(new Set(deliveryDates));
    const updated = publications.slice();
    const index = updated.findIndex((item) => item.id === publication.id);
    if (index === -1) updated.push(publication);
    else updated[index] = publication;
    validatePublications(updated);
    const publicationIds = new Set(updated.map((item) => item.id));
    validateCustomers(customers, publicationIds);
    saveStoredValue(STORAGE_KEYS.publications, updated, configurationStorageAvailable);
    publications = updated;
    form.hidden = true;
    document.querySelector("#publication-detail").hidden = true;
    renderPublications();
    renderCustomers();
    setStatus(`Saved ${publication.name} in this browser.`);
  } catch (error) {
    setStatus(error.message);
  }
}

function renderBill(bill) {
  const output = document.querySelector("#bill-output");
  output.replaceChildren();
  output.append(element("h2", `மாதாந்திர செய்தித்தாள் கட்டண விவரம் — ${bill.month}`, "bill-title"));
  bill.customers.forEach((customer) => {
    const section = document.createElement("section");
    section.className = "bill-customer view-card";
    section.append(element("h3", `வாடிக்கையாளர்: ${customer.customer_name}`));
    section.append(element("p", `மாதம்: ${bill.month}`));
    const table = document.createElement("table");
    table.className = "bill-table";
    const header = document.createElement("tr");
    ["செய்தித்தாள் / புத்தகம்", "Delivered days", "Amount (INR)"].forEach((label) => {
      header.append(element("th", label));
    });
    const thead = document.createElement("thead");
    thead.append(header);
    table.append(thead);
    const body = document.createElement("tbody");
    customer.items.forEach((item) => {
      const row = document.createElement("tr");
      row.append(
        element("td", item.publication_name),
        element("td", String(item.delivered_days)),
        element("td", item.amount)
      );
      body.append(row);
    });
    table.append(body);
    section.append(table);
    section.append(element(
      "p",
      `மாதாந்திர விநியோகக் கட்டணம்: ₹${customer.delivery_charge || "0.00"}`,
    ));
    section.append(element("p", `விநியோகம் இல்லாத நாட்கள்: ${customer.skip_dates.join(", ") || "-"}`));
    section.append(element("p", `மொத்த தொகை: ₹${customer.total}`, "bill-total"));
    output.append(section);
  });
  billIsLoaded = true;
  currentBill = bill;
  document.querySelector("#print-bill").disabled = false;
  document.querySelector("#download-bill").disabled = false;
}

function loadBrowserBill() {
  const month = document.querySelector("#bill-month").value;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    setStatus("Select a valid billing month.");
    return;
  }
  const bill = bills[month];
  if (!bill) {
    setStatus(`No saved bill for ${month}. Generate a bill first.`);
    document.querySelector("#print-bill").disabled = true;
    document.querySelector("#download-bill").disabled = true;
    return;
  }
  renderBill(bill);
  setStatus(`Loaded ${month} bill from browser storage.`);
}

async function generateSelectedBill() {
  try {
    const month = document.querySelector("#bill-month").value;
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
      throw new Error("Select a valid billing month.");
    }
    if (!configurationStorageAvailable) throw new Error("Customer and publication data have not loaded.");
    if (!billStorageAvailable) throw new Error("Browser storage for bill snapshots is unavailable.");
    const { generateMonthlyBill } = await import("./billing.mjs");
    const bill = generateMonthlyBill(customers, publications, month);
    const updated = { ...bills, [month]: bill };
    saveStoredValue(STORAGE_KEYS.bills, updated, billStorageAvailable);
    bills = updated;
    renderBill(bill);
    setStatus(`Generated and saved the ${month} bill in this browser.`);
  } catch (error) {
    setStatus(`Could not generate bill: ${error.message}`);
  }
}

function downloadCurrentBill() {
  if (!currentBill) {
    setStatus("Generate or load a bill before downloading it.");
    return;
  }
  const blob = new Blob([`${JSON.stringify(currentBill, null, 2)}\n`], {
    type: "application/json;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${currentBill.month}.json`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  setStatus(`Downloaded the ${currentBill.month} bill JSON.`);
}

function exportBillingData() {
  try {
    if (!configurationStorageAvailable) throw new Error("Customer and publication data have not loaded.");
    const publicationIds = new Set(publications.map((item) => item.id));
    validateCustomers(customers, publicationIds);
    const bundle = {
      schema_version: 1,
      exported_at: new Date().toISOString(),
      customers,
      publications,
      bills,
    };
    const blob = new Blob([`${JSON.stringify(bundle, null, 2)}\n`], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "paperbilling-backup.json";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus("Downloaded a private backup of this browser's customers, publications, and bills.");
  } catch (error) {
    setStatus(error.message);
  }
}

document.querySelectorAll("[data-view]").forEach((button) => {
  button.addEventListener("click", () => {
    document.querySelectorAll(".view").forEach((view) => { view.hidden = true; });
    document.querySelector(`#${button.dataset.view}-view`).hidden = false;
  });
});

document.querySelector("#new-customer").addEventListener("click", () => openCustomerForm());
document.querySelector("#customer-cancel").addEventListener("click", () => {
  document.querySelector("#customer-form").hidden = true;
});
document.querySelector("#customer-form").addEventListener("submit", saveCustomer);
document.querySelector("#customer-search").addEventListener("input", (event) => renderCustomers(event.target.value));
document.querySelector("#new-publication").addEventListener("click", () => openPublicationForm());
document.querySelector("#publication-cancel").addEventListener("click", () => {
  document.querySelector("#publication-form").hidden = true;
});
document.querySelector("#publication-form").addEventListener("submit", savePublication);
document.querySelector("#delivery-mode").addEventListener("change", (event) => {
  document.querySelector("#delivery-weekdays").disabled = event.target.value !== "weekdays";
});
document.querySelector("#publication-search").addEventListener("input", (event) => renderPublications(event.target.value));
document.querySelector("#load-bill").addEventListener("click", loadBrowserBill);
document.querySelector("#generate-bill").addEventListener("click", generateSelectedBill);
document.querySelector("#print-bill").addEventListener("click", () => {
  if (billIsLoaded) window.print();
});
document.querySelector("#download-bill").addEventListener("click", downloadCurrentBill);
document.querySelector("#bill-month").addEventListener("input", (event) => {
  document.querySelector("#bill-output").replaceChildren();
  billIsLoaded = false;
  currentBill = null;
  document.querySelector("#print-bill").disabled = true;
  document.querySelector("#download-bill").disabled = true;
});
document.querySelector("#export-data").addEventListener("click", exportBillingData);

initializeBills();
document.querySelector("#download-bill").disabled = true;
initializeConfiguration();

if ("serviceWorker" in navigator && location.protocol !== "file:") {
  navigator.serviceWorker.register("./sw.js").catch((error) => {
    setStatus(`Offline cache registration failed: ${error.message}`);
  });
}
