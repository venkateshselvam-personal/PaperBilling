const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const YEAR_MONTH_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])$/;

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseIsoDate(value, label) {
  if (typeof value !== "string" || !ISO_DATE_PATTERN.test(value) || Number(value.slice(0, 4)) < 1) {
    throw new Error(`${label} must use YYYY-MM-DD format.`);
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new Error(`${label} must use YYYY-MM-DD format.`);
  }
  return value;
}

function isIsoDate(value) {
  try {
    parseIsoDate(value, "Date");
    return true;
  } catch {
    return false;
  }
}

function priceToPaise(value, label) {
  if (typeof value === "boolean" || (typeof value !== "number" && typeof value !== "string")) {
    throw new Error(`${label} must be numeric.`);
  }
  const text = String(value);
  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) {
    throw new Error(`${label} must be non-negative with at most two decimal places.`);
  }
  const numericValue = Number(text);
  if (!Number.isFinite(numericValue) || !Number.isSafeInteger(Math.round(numericValue * 100))) {
    throw new Error(`${label} is outside the supported currency range.`);
  }
  const [rupees, fraction = ""] = text.split(".");
  return BigInt(rupees) * 100n + BigInt((fraction + "00").slice(0, 2));
}

function formatPaise(amount) {
  const rupees = amount / 100n;
  const paise = String(amount % 100n).padStart(2, "0");
  return `${rupees}.${paise}`;
}

function validateConfiguration(customers, publications) {
  if (!Array.isArray(customers) || !Array.isArray(publications)) {
    throw new Error("Customer and publication data must be arrays.");
  }

  const publicationById = new Map();
  publications.forEach((publication, index) => {
    if (!isRecord(publication)) throw new Error(`Publication at index ${index} must be an object.`);
    if (typeof publication.id !== "string" || !publication.id || publicationById.has(publication.id)) {
      throw new Error(`Publication at index ${index} has a missing or duplicate ID.`);
    }
    if (typeof publication.name !== "string" || !publication.name.trim()) {
      throw new Error(`Publication ${publication.id} must have a name.`);
    }
    if (!["newspaper", "book"].includes(publication.type)) {
      throw new Error(`Publication ${publication.id} type must be newspaper or book.`);
    }
    priceToPaise(publication.default_price, `Default price for ${publication.id}`);

    for (const [field, dateKeys] of [["weekday_prices", false], ["special_prices", true]]) {
      const prices = publication[field] == null ? {} : publication[field];
      if (!isRecord(prices)) throw new Error(`${field} for ${publication.id} must be an object.`);
      for (const [key, price] of Object.entries(prices)) {
        if (dateKeys) {
          parseIsoDate(key, `${field} key`);
        } else if (!WEEKDAYS.includes(key)) {
          throw new Error(`Unknown weekday for publication ${publication.id}: ${key}.`);
        }
        priceToPaise(price, `${field} price for ${publication.id}`);
      }
    }

    if (
      publication.delivery_weekdays !== undefined
      && (
        !Array.isArray(publication.delivery_weekdays)
        || !publication.delivery_weekdays.every((day) => WEEKDAYS.includes(day))
      )
    ) {
      throw new Error(`Delivery weekdays for ${publication.id} must contain weekday names.`);
    }
    if (
      publication.delivery_dates !== undefined
      && (
        !Array.isArray(publication.delivery_dates)
        || !publication.delivery_dates.every(isIsoDate)
      )
    ) {
      throw new Error(`Delivery dates for ${publication.id} must use YYYY-MM-DD format.`);
    }
    publicationById.set(publication.id, publication);
  });

  const customerIds = new Set();
  customers.forEach((customer, index) => {
    if (!isRecord(customer)) throw new Error(`Customer at index ${index} must be an object.`);
    if (typeof customer.id !== "string" || !customer.id || customerIds.has(customer.id)) {
      throw new Error(`Customer at index ${index} has a missing or duplicate ID.`);
    }
    if (typeof customer.name !== "string" || !customer.name.trim()) {
      throw new Error(`Customer ${customer.id} must have a name.`);
    }
    if (customer.mobile !== undefined && typeof customer.mobile !== "string") {
      throw new Error(`Mobile number for ${customer.id} must be a string.`);
    }
    if (customer.delivery_charge !== undefined) {
      priceToPaise(customer.delivery_charge, `Monthly delivery charge for ${customer.id}`);
    }
    const subscriptions = customer.subscriptions === undefined ? [] : customer.subscriptions;
    const skipDates = customer.skip_dates === undefined ? [] : customer.skip_dates;
    if (!Array.isArray(subscriptions) || !subscriptions.every((id) => typeof id === "string" && id)) {
      throw new Error(`Subscriptions for ${customer.id} must be an array of publication IDs.`);
    }
    if (new Set(subscriptions).size !== subscriptions.length) {
      throw new Error(`Customer ${customer.id} has duplicate subscription IDs.`);
    }
    for (const publicationId of subscriptions) {
      if (!publicationById.has(publicationId)) {
        throw new Error(`Unknown publication ID ${publicationId} for customer ${customer.id}.`);
      }
    }
    if (!Array.isArray(skipDates)) throw new Error(`Skipped dates for ${customer.id} must be an array.`);
    skipDates.forEach((date) => parseIsoDate(date, `Skipped date for ${customer.id}`));
    customerIds.add(customer.id);
  });

  return publicationById;
}

function weekdayName(year, month, day) {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(0, 0, 0, 0);
  return WEEKDAYS[date.getUTCDay()];
}

function monthDays(year, month) {
  if (month === 2) {
    const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    return leapYear ? 29 : 28;
  }
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

function isScheduled(publication, date, weekday) {
  if ((publication.delivery_dates || []).includes(date)) return true;
  if (publication.delivery_weekdays !== undefined) {
    return publication.delivery_weekdays.includes(weekday);
  }
  return true;
}

function applicablePrice(publication, date, weekday) {
  const specialPrices = publication.special_prices || {};
  if (Object.prototype.hasOwnProperty.call(specialPrices, date)) {
    return priceToPaise(specialPrices[date], `Special price for ${publication.id} on ${date}`);
  }
  const weekdayPrices = publication.weekday_prices || {};
  if (Object.prototype.hasOwnProperty.call(weekdayPrices, weekday)) {
    return priceToPaise(weekdayPrices[weekday], `Weekday price for ${publication.id} on ${weekday}`);
  }
  return priceToPaise(publication.default_price, `Default price for ${publication.id}`);
}

export function generateMonthlyBill(customers, publications, yearMonth) {
  const monthMatch = typeof yearMonth === "string" ? YEAR_MONTH_PATTERN.exec(yearMonth) : null;
  if (!monthMatch || Number(monthMatch[1]) < 1) {
    throw new Error("Billing month must use YYYY-MM format.");
  }
  const year = Number(monthMatch[1]);
  const month = Number(monthMatch[2]);
  const publicationById = validateConfiguration(customers, publications);
  const daysInMonth = monthDays(year, month);
  const billCustomers = customers.map((customer) => {
    const skipDates = Array.from(new Set(customer.skip_dates || [])).sort();
    const skipSet = new Set(skipDates);
    const itemTotals = new Map();

    for (let day = 1; day <= daysInMonth; day += 1) {
      const date = `${yearMonth}-${String(day).padStart(2, "0")}`;
      if (skipSet.has(date)) continue;
      const weekday = weekdayName(year, month, day);

      for (const publicationId of customer.subscriptions || []) {
        const publication = publicationById.get(publicationId);
        if (!isScheduled(publication, date, weekday)) continue;
        const item = itemTotals.get(publicationId) || {
          publication_id: publicationId,
          publication_name: publication.name,
          delivered_days: 0,
          amount_paise: 0n,
          rate_and_delivery: [],
        };
        const paise = applicablePrice(publication, date, weekday);
        item.delivered_days += 1;
        item.amount_paise += paise;
        item.rate_and_delivery.push({ date, price: formatPaise(paise) });
        itemTotals.set(publicationId, item);
      }
    }

    const items = (customer.subscriptions || []).map((publicationId) => {
      const item = itemTotals.get(publicationId);
      if (item) {
        return {
          publication_id: item.publication_id,
          publication_name: item.publication_name,
          delivered_days: item.delivered_days,
          amount: formatPaise(item.amount_paise),
          rate_and_delivery: item.rate_and_delivery,
        };
      }
      return {
        publication_id: publicationId,
        publication_name: publicationById.get(publicationId).name,
        delivered_days: 0,
        amount: "0.00",
        rate_and_delivery: [],
      };
    });
    const deliveryChargePaise = priceToPaise(
      customer.delivery_charge === undefined ? 0 : customer.delivery_charge,
      `Monthly delivery charge for ${customer.id}`,
    );
    const itemTotalPaise = items.reduce(
      (total, item) => total + priceToPaise(item.amount, `Amount for ${customer.id}`),
      0n,
    );

    return {
      customer_id: customer.id,
      customer_name: customer.name,
      skip_dates: skipDates,
      items,
      delivery_charge: formatPaise(deliveryChargePaise),
      total: formatPaise(itemTotalPaise + deliveryChargePaise),
    };
  });

  return {
    month: yearMonth,
    currency: "INR",
    customers: billCustomers,
  };
}
