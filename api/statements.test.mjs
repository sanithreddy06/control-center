import assert from "node:assert/strict";
import test from "node:test";
import { statementRows, bankDate, pdfRows } from "./statements.mjs";
test("Indian bank exports, preamble, repeated header and signed amounts", () => {
  const header =
    "Date,Narration,Chq./Ref.No.,Value Dt,Withdrawal Amt.,Deposit Amt.,Closing Balance";
  const rows = statementRows(
    [
      "Account Statement",
      header,
      '01/04/26,"Store, Bengaluru",0012,02/04/26,"1,23,456.70",,"2,00,000.00"',
      header,
      '02/04/26,Interest,0013,03/04/26,,55.14,"2,00,055.14"',
    ].join("\n"),
  );
  assert.equal(rows[0].amount, "-123456.70");
  assert.equal(rows[0].reference, "0012");
  assert.equal(rows[0].posting_date, "2026-04-02");
  assert.equal(rows[1].balance, "200055.14");
  assert.equal(rows[0].description, "Store, Bengaluru");
});
test("tab delimited reverse chronological export and direction markers", () => {
  const rows = statementRows(
    "Txn Date\tDetails\tAmount (INR)\tDr/Cr\tBalance\n03-Apr-2026\tCafe\t₹ 120.50\tDR\t879.50\n02-Apr-2026\tGift\t1,000\tCR\t1000",
  );
  assert.deepEqual(
    rows.map((x) => x.amount),
    ["-120.50", "1000.00"],
  );
  assert.equal(
    statementRows("Date;Particulars;Amount\n18.03.2026;Dinner;450.00 Dr")[0]
      .amount,
    "-450.00",
  );
  assert.equal(bankDate("29 Feb 2024"), "2024-02-29");
});
test("reject bad dates, conflicting or malformed amounts and unbalanced imports", () => {
  assert.throws(() => bankDate("29/02/2025"));
  for (const x of ["1,2", "12.333", "+40 DR", "123e5"])
    assert.throws(() =>
      statementRows('date,description,amount\n01-01-26,Test,"' + x + '"'),
    );
  assert.throws(() =>
    statementRows("Date,Remarks,Debit,Credit\n01-01-26,Test,2,3"),
  );
  assert.throws(() =>
    statementRows(
      "Date,Details,Amount,Balance\n01/01/26,A,1,101\n02/01/26,B,-10,92",
    ),
  );
});
test("PDF split columns, value dates and running balance", () => {
  const rows = pdfRows([
    "Statement of Account",
    "Txn Date Value Date Particulars Debit Credit Balance",
    "03-04-2026 04-04-2026 Corner Store 120.00 - 880.00",
    "Page 1 of 2",
    "04-04-2026 Refund - 20.00 900.00",
  ]);
  assert.equal(rows[1][2], "-120.00");
  assert.equal(rows[1][5], "2026-04-04");
  assert.equal(rows[2][2], "20.00");
  assert.throws(() =>
    pdfRows([
      "Date Description Debit Credit Balance",
      "01-01-2026 Store 120.00 880.00",
    ]),
  );
});
test("OFX SGML, QFX XML, QIF and alternate bank columns", () => {
  const text =
    "<OFX><CURDEF>INR<BANKTRANLIST><STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260413120000[5.5:IST]<TRNAMT>-52.40<FITID>001<NAME>A &amp; B<MEMO>Cafe</STMTTRN></BANKTRANLIST></OFX>";
  const [row] = statementRows(text);
  assert.equal(row.reference, "001");
  assert.equal(row.description, "A & B · Cafe");
  assert.equal(row.amount, "-52.40");
  assert.equal(
    statementRows(text.replace("INR", "INR</CURDEF>"))[0].date,
    "2026-04-13",
  );
  assert.throws(() => statementRows(text.replace("INR", "USD")));
  assert.throws(() => statementRows(text.replace("</STMTTRN>", "")));
  assert.equal(
    statementRows("!Type:Bank\nD15/04/2026\nT-42.00\nPCafe\n^")[0].merchant,
    "Cafe",
  );
  assert.equal(
    statementRows(
      "Value Date|Transaction Details|Money Out|Money In\n12Apr26|Ride|45|",
    )[0].amount,
    "-45.00",
  );
});
