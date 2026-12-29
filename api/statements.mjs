import { parse } from "csv-parse/sync";
const aliases = {
  date: [
    "date",
    "transactiondate",
    "txndate",
    "trandate",
    "transdate",
    "transactiondatetime",
    "txndatetime",
    "transactiondt",
    "trndate",
    "trandt",
    "transactiondateandtime",
    "dateandtime",
    "txndt",
  ],
  posting_date: ["postingdate", "valuedate", "valuedt", "postdate"],
  description: [
    "description",
    "transactiondescription",
    "particulars",
    "narration",
    "remarks",
    "details",
    "transactionparticulars",
    "txndetails",
    "transactionremarks",
    "transactiondetails",
    "transactionnarration",
    "narrative",
    "transactionparticular",
    "trnparticulars",
    "transactioninfo",
    "memo",
    "payeeandmemo",
  ],
  reference: [
    "reference",
    "referenceno",
    "referencenumber",
    "refno",
    "chequeno",
    "chqno",
    "chqrefno",
    "refnochequeno",
    "refnochequenum",
    "chqrefnumber",
    "chequerefno",
    "chequereferenceno",
    "transactionreference",
    "bankreferenceno",
    "instrumentno",
    "chqnorefno",
    "utr",
    "transactionid",
    "transactionrefno",
    "utrno",
    "rrn",
  ],
  amount: [
    "amount",
    "transactionamount",
    "txnamt",
    "txnamount",
    "amountinr",
    "amountinrs",
    "amt",
  ],
  debit: [
    "debit",
    "withdrawal",
    "withdrawals",
    "withdrawalamt",
    "withdrawalamount",
    "debitamount",
    "debitamt",
    "debitinr",
    "withdrawaldr",
    "withdrawaldramount",
    "debitdr",
    "debitwithdrawal",
    "paidout",
    "moneyout",
    "withdrawalamountinr",
    "dr",
    "debits",
  ],
  credit: [
    "credit",
    "deposit",
    "deposits",
    "depositamt",
    "depositamount",
    "creditamount",
    "creditamt",
    "creditinr",
    "depositcr",
    "creditcr",
    "creditdeposit",
    "paidin",
    "moneyin",
    "depositamountinr",
    "cr",
    "credits",
  ],
  direction: [
    "drcr",
    "crdr",
    "debitcredit",
    "creditdebit",
    "transactiontype",
    "txntype",
    "direction",
    "type",
    "drcrindicator",
    "creditdebitindicator",
  ],
  balance: [
    "balance",
    "closingbalance",
    "runningbalance",
    "availablebalance",
    "balanceinr",
    "balanceinrs",
    "balanceamount",
    "closingbalanceinr",
    "runningbalanceinr",
    "balanceaftertransaction",
    "balanceaftertxn",
  ],
  category: ["category"],
  currency: ["currency", "ccy"],
  merchant: ["merchant", "payee", "counterparty"],
  status: ["status", "transactionstatus"],
};
const names = new Map(
  Object.entries(aliases).flatMap(([field, list]) =>
    list.map((k) => [k, field]),
  ),
);
const header = (s) =>
  names.get(
    String(s)
      .toLowerCase()
      .replace(/\((inr|rs\.?)\)/g, "")
      .replace(/[^a-z]/g, ""),
  );
const isHeader = (keys) =>
  (keys.includes("date") || keys.includes("posting_date")) &&
  keys.includes("description") &&
  keys.some((k) => ["debit", "credit", "amount"].includes(k));
const invalid = (message) => {
  throw Error(message);
};
export function bankDate(value) {
  const input = String(value)
    .trim()
    .replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3")
    .replace(/^(\d{1,2})([a-z]{3})(\d{2,4})$/i, "$1-$2-$3")
    .replace(/^(\d{1,2}[-./]\d{1,2}[-./]\d{2,4})[,]/, "$1")
    .replace(/(?:T|\s+)\d\d?:\d\d(?::\d\d)?(?:\s*[ap]m)?$/i, "");
  const match = input.match(
    /^(\d{1,4})[-/. ]([a-z]{3,9}|\d{1,2})[-/. ](\d{2}|\d{4})$/i,
  );
  if (!match) invalid("Missing or invalid date");
  let [, d, m, y] = match;
  if (d.length === 4) [d, y] = [y, d];
  if (y.length === 2) y = (Number(y) < 70 ? "20" : "19") + y;
  if (/[a-z]/i.test(m))
    m = String(
      1 +
        "jan feb mar apr may jun jul aug sep oct nov dec"
          .split(" ")
          .indexOf(m.slice(0, 3).toLowerCase()),
    );
  const date = y + "-" + m.padStart(2, "0") + "-" + d.padStart(2, "0");
  if (
    !Number.isFinite(Date.parse(date)) ||
    new Date(date).toISOString().slice(0, 10) !== date
  )
    invalid("Invalid calendar date");
  return date;
}
function money(input) {
  const raw = String(input || "").trim();
  if (!raw || /^(-+|—|nil|n\/a)$/i.test(raw)) return null;
  let v = raw.replace(/^(?:₹|inr|rs\.?)\s*/i, "").trim();
  const suffix = v.match(/\s*(cr|dr)\.?$/i);
  if (suffix) v = v.slice(0, -suffix[0].length).trim();
  const parens = /^\(.+\)$/.test(v);
  if (parens) v = v.slice(1, -1);
  if (
    !/^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})+,\d{3})(?:\.\d{1,2})?$/.test(
      v,
    )
  )
    invalid("Invalid amount");
  const negative = parens || v.startsWith("-");
  const marker = suffix?.[1].toLowerCase();
  if ((negative && marker === "cr") || (v.startsWith("+") && marker === "dr"))
    invalid("Conflicting signs");
  const [whole, frac = ""] = v.replace(/[,+-]/g, "").split(".");
  if (whole.length > 10) invalid("Amount out of range");
  const cents = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
  return {
    cents: negative || marker === "dr" ? -cents : cents,
    explicit: negative || !!marker || v.startsWith("+"),
  };
}
const amountText = (n) => (n / 100).toFixed(2);
function normalize(row) {
  const dir = (row.direction || "").trim().toLowerCase();
  const type = (row.status || dir).toLowerCase();
  if (
    row.status &&
    !/^(failed|declined|rejected|cancelled|pending|processing|refund|reversal|transfer|posted|completed|success|successful|settled)$/i.test(
      row.status,
    )
  )
    invalid("Unknown transaction status");
  const raw = money(row.amount),
    debit = money(row.debit),
    credit = money(row.credit);
  if (debit?.cents && credit?.cents)
    invalid("Both debit and credit are populated");
  if (credit?.cents < 0 || (debit?.explicit && debit.cents > 0))
    invalid("Column and sign disagree");
  const split = debit?.cents ? -Math.abs(debit.cents) : credit?.cents;
  const sign = /^(dr\.?|debit|withdrawal|d)$/.test(dir)
    ? -1
    : /^(cr\.?|credit|deposit|c)$/.test(dir)
      ? 1
      : 0;
  if (
    dir &&
    !sign &&
    !split &&
    !raw?.explicit &&
    !/^(posted|failed|pending|transfer|reversal|refund|declined|processing|cancelled|rejected|completed|success|settled)$/.test(
      dir,
    )
  )
    invalid("Unknown debit or credit direction");
  let cents = raw?.cents ?? split;
  if (!cents) invalid("Missing or zero amount");
  if (sign && Math.sign(cents) !== sign) {
    if (raw?.explicit || !raw) invalid("Direction and sign disagree");
    cents = sign * Math.abs(cents);
  }
  if (split && split !== cents) invalid("Amounts disagree");
  if (!row.description || row.description.length > 500)
    invalid("Missing or oversized description");
  if (row.currency && row.currency.toUpperCase() !== "INR")
    invalid("Only INR is supported");
  const balance = money(row.balance);
  return {
    ...row,
    date: bankDate(row.date),
    posting_date: row.posting_date ? bankDate(row.posting_date) : "",
    amount: amountText(cents),
    currency: "INR",
    balance: balance ? amountText(balance.cents) : "",
    type: /^(failed|declined|rejected|cancelled)$/.test(type)
      ? "failed"
      : /^(pending|processing)$/.test(type)
        ? "pending"
        : /^(refund|reversal|transfer|posted)$/.test(type)
          ? type
          : "",
  };
}
export function statementRows(csv) {
  if (/^(?:OFXHEADER:|<OFX>|<\?xml|<\?OFX)/i.test(csv.trimStart()))
    return ofx(csv);
  if (/^!Type:/i.test(csv.trimStart())) return qif(csv);
  let matrix, index, keys;
  for (const delimiter of [",", "\t", ";", "|"]) {
    try {
      matrix = parse(csv, {
        delimiter,
        trim: true,
        bom: true,
        skip_empty_lines: true,
        relax_column_count: true,
        max_record_size: 65536,
      });
    } catch {
      continue;
    }
    index = matrix.findIndex((r) => isHeader(r.map(header)));
    if (index >= 0) {
      keys = matrix[index].map(header);
      break;
    }
  }
  if (!keys)
    invalid("Expected date, description and amount or debit/credit columns");
  const fields = keys.filter(Boolean);
  if (new Set(fields).size !== fields.length) invalid("Duplicate column names");
  const rows = [];
  for (const [n, line] of matrix.entries()) {
    if (
      n <= index ||
      line.every((x) => !x) ||
      line.map(header).join("|") === keys.join("|")
    )
      continue;
    if (
      /^(opening balance|closing balance|total|grand total|statement summary|balance brought forward)$/i.test(
        line.find((x) => x.trim()) || "",
      ) &&
      !/^\d/.test(line[keys.indexOf("date")] || "")
    )
      continue;
    if (line.length !== keys.length) invalid("Column count at row " + (n + 1));
    const row = Object.fromEntries(
      keys.flatMap((k, i) => (k ? [[k, line[i].trim()]] : [])),
    );
    try {
      if (!keys.includes("date")) row.date = row.posting_date;
      rows.push(normalize(row));
    } catch (e) {
      invalid("Row " + (n + 1) + " · " + e.message);
    }
  }
  if (!rows.length || rows.length > 1000) invalid("Expected 1 to 1000 records");
  const posted = rows.filter((r) => !["failed", "pending"].includes(r.type));
  const balances = posted.every((r) => r.balance);
  if (balances && posted.length > 1) {
    const consistent = (list) =>
      list
        .slice(1)
        .every(
          (r, i) =>
            list[i].date <= r.date &&
            money(list[i].balance).cents + money(r.amount).cents ===
              money(r.balance).cents,
        );
    if (!consistent(posted) && !consistent([...posted].reverse()))
      invalid(
        "Running balances do not reconcile. Check dates, missing rows and debit signs.",
      );
  }
  return rows;
}
export function pdfRows(lines) {
  const rows = [
    ["date", "description", "amount", "reference", "balance", "posting_date"],
  ];
  let balance = false,
    split = false;
  const grouped = [];
  for (const raw of lines) {
    const current = raw.trim();
    const prev = grouped.at(-1) || "";
    if (
      /^\d{1,4}[-/.]/.test(prev) &&
      !/^\d{1,4}[-/.]/.test(current) &&
      !/[0-9]\.\d{2}/.test(prev) &&
      /\d\.\d{2}/.test(current) &&
      !/^\s*(?:total|closing balance|opening balance)/i.test(current)
    ) {
      grouped[grouped.length - 1] = prev + " " + current;
    } else if (current) grouped.push(current);
  }
  for (const raw of grouped) {
    let line = raw.replace(/\s+/g, " ").trim();
    if (!line || /^page\s+\d+(?:\s+(?:of|\/)\s*\d+)?$/i.test(line)) continue;
    if (
      /date/i.test(line) &&
      /description|narration|particulars|remarks|details/i.test(line)
    ) {
      balance = /balance/i.test(line);
      split = /debit|withdrawal/i.test(line) && /credit|deposit/i.test(line);
      continue;
    }
    if (
      /^(?:opening balance|closing balance|balance brought forward|account statement|statement of account|statement period|account number|account no\b|branch:|ifsc:)/i.test(
        line,
      )
    )
      continue;
    const date = /^(\d{1,4}[-./](?:\d{1,2}|[a-z]{3})[-./]\d{2,4})\s+/i;
    line = line.replace(/^(\d{1,2}) ([a-z]{3}) (\d{4}) /i, "$1-$2-$3 ");
    const first = line.match(date);
    if (!first) invalid("Unrecognized statement line");
    line = line.slice(first[0].length);
    const second = line.match(date);
    if (second) line = line.slice(second[0].length);
    const tokens = line
      .replace(/(\d)\s+(DR|CR)\b/gi, "$1$2")
      .replace(/₹\s*/g, "")
      .split(" ");
    const amountPattern =
      /^(?:[+-]?[\d,]+\.\d{2}(?:CR|DR)?|\([\d,]+\.\d{2}\)|-+)$/i;
    const ref = !amountPattern.test(tokens.at(-1)) ? tokens.pop() : "";
    const closing = balance ? tokens.pop() : "";
    if (balance && !money(closing)) invalid("Missing closing balance");
    let amount = tokens.pop();
    if (!amountPattern.test(amount)) invalid("Missing amount");
    if (split) {
      const previous = tokens.at(-1);
      if (amountPattern.test(previous)) {
        const debit = money(tokens.pop()),
          credit = money(amount);
        if (
          credit?.cents < 0 ||
          (debit?.explicit && debit.cents > 0) ||
          !!debit?.cents === !!credit?.cents
        )
          invalid("Ambiguous debit and credit");
        amount = amountText(
          debit?.cents ? -Math.abs(debit.cents) : credit.cents,
        );
      } else if (!money(amount)?.explicit)
        invalid("Missing debit or credit direction");
    } else if (amountPattern.test(tokens.at(-1)))
      invalid("Ambiguous amount columns");
    if (!tokens.length || !money(amount))
      invalid("Missing description or amount");
    rows.push([
      bankDate(first[1]),
      tokens.join(" "),
      amountText(money(amount).cents),
      ref,
      closing,
      second ? bankDate(second[1]) : "",
    ]);
  }
  return rows;
}

// Only read transaction fields. Never interpret XML entities or resolve URLs.
function ofx(text) {
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) invalid("Unsupported XML declaration");
  const field = (block, key) =>
    block
      .match(new RegExp("<" + key + ">([^<\\r\\n]*)", "i"))?.[1]
      .trim()
      .replaceAll("&amp;", "&")
      .replaceAll("&lt;", "<")
      .replaceAll("&gt;", ">") || "";
  const currencies = [...text.matchAll(/<CURDEF>\s*([a-z]+)/gi)];
  if (
    !currencies.length ||
    currencies.some((x) => x[1].toUpperCase() !== "INR")
  )
    invalid("Expected INR statement");
  if ([...text.matchAll(/<BANKTRANLIST>/gi)].length !== 1)
    invalid("Import one account at a time");
  const blocks = text.split(/<STMTTRN>/i).slice(1);
  if (!blocks.length || blocks.length > 1000)
    invalid("Expected 1 to 1000 records");
  const date = (value) => {
    if (!/^\d{8}(?:\d{6}(?:\.\d+)?(?:\[[^\]]*\])?)?$/.test(value))
      invalid("Invalid OFX date");
    return (
      value.slice(0, 4) + "-" + value.slice(4, 6) + "-" + value.slice(6, 8)
    );
  };
  return blocks.map((block) => {
    if (!/<\/STMTTRN>/i.test(block)) invalid("Incomplete OFX transaction");
    const get = (k) => field(block.split(/<\/STMTTRN>/i)[0], k);
    const merchant = get("NAME"),
      memo = get("MEMO"),
      posted = date(get("DTPOSTED"));
    const amount = get("TRNAMT");
    if (!amount) invalid("Missing transaction amount");
    return normalize({
      date: get("DTUSER") ? date(get("DTUSER")) : posted,
      posting_date: posted,
      merchant,
      description: [...new Set([merchant, memo].filter(Boolean))].join(" · "),
      amount,
      reference: get("FITID") || get("CHECKNUM"),
      direction: get("TRNTYPE") === "XFER" ? "transfer" : "",
      currency: get("CURSYM") || "INR",
    });
  });
}
function qif(text) {
  const rows = [];
  let row = {};
  for (const line of text.trim().split(/\r\n?|\n/)) {
    if (!line.trim()) continue;
    if (line.startsWith("!")) {
      if (!/^!Type:(Bank|Cash|CCard)$/i.test(line) || rows.length)
        invalid("Expected one QIF bank, cash or card account");
      continue;
    }
    if (line === "^") {
      if (rows.length >= 1000) invalid("Too many records");
      rows.push(
        normalize({
          date: row.D,
          description: [row.P, row.M].filter(Boolean).join(" · "),
          amount: row.T,
          merchant: row.P || "",
          category: row.L || "Other",
          reference: row.N || "",
        }),
      );
      row = {};
    } else {
      const key = line[0];
      if ("SE$%".includes(key))
        invalid("Split QIF transactions require a CSV export");
      if (row[key] !== undefined) invalid("Duplicate QIF field");
      row[key] = line.slice(1).trim();
    }
  }
  if (Object.keys(row).length || !rows.length)
    invalid("Incomplete QIF statement");
  return rows;
}
