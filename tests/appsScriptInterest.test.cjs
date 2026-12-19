const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

function mockSheet() {
  const rows = [];
  return {
    rows,
    getLastRow: () => rows.length,
    getLastColumn: () => rows[0]?.length || 0,
    getMaxColumns: () => 80,
    appendRow(values) { rows.push(Array.from(values, (value) => typeof value === "string" ? value.replace(/^\x27/, "") : value)); },
    getRange(row, col, height = 1, width = 1) {
      const matrix = (display) => Array.from({ length: height }, (_, y) =>
        Array.from({ length: width }, (_, x) => {
          const value = rows[row + y - 1]?.[col + x - 1] ?? "";
          return display && typeof value === "boolean" ? String(value).toUpperCase() : value;
        })
      );
      const store = (next) => {
        next.forEach((line, y) => {
          rows[row + y - 1] ||= [];
          line.forEach((value, x) => { rows[row + y - 1][col + x - 1] = typeof value === "string" ? value.replace(/^'/, "") : value; });
        });
      };
      return {
        setValue(value) { store([[value]]); },
        getValues: () => matrix(false),
        getDisplayValues: () => matrix(true),
        setValues: store,
        createTextFinder(key) {
          return {
            matchEntireCell() { return this; },
            findNext() {
              const match = matrix(false).findIndex((line) => line[0] === key);
              return match < 0 ? null : { getRow: () => row + match };
            },
          };
        },
      };
    },
  };
}

function fixture({ buildBilling = false, liveBilling = false } = {}) {
  const sheets = new Map();
  const email = [];
  const spreadsheet = {
    getSheetByName: (name) => sheets.get(name),
    insertSheet(name) { const sheet = mockSheet(); sheets.set(name, sheet); return sheet; },
  };
  const context = vm.createContext({
    PropertiesService: { getScriptProperties: () => ({
      getProperty: (name) => name === "APEX_BUILD_BILLING_TEST" ? (buildBilling ? "1" : null) :
        name === "APEX_BUILD_BILLING_LIVE" ? (liveBilling ? "1" : null) : "test-only",
    }) },
    ContentService: {
      MimeType: { JSON: "application/json" },
      createTextOutput(value) {
        const result = JSON.parse(value);
        Object.defineProperty(result, "setMimeType", { value: () => result });
        return result;
      },
    },
    SpreadsheetApp: { getActive: () => spreadsheet, flush: () => {} },
    LockService: { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }) },
    Utilities: { formatDate: () => "2026-12-02 10:00 AM", getUuid: () => "test-build-billing-key" },
    GmailApp: { sendEmail(...args) { email.push(args); } },
  });
  vm.runInContext(fs.readFileSync("apps-script/Code.gs", "utf8"), context);
  const request = (overrides = {}) => context.apexInterestRequest_({
    operation: "start", key: "a".repeat(64), reference: "APX-ABCD1234", product: "both", source: "ad",
    token: "test-only-token", details: { name: "Example", email: "example@example.com", zip: "01234", consent: false }, ...overrides,
  });
  const rows = (name) => {
    const [headers, ...data] = sheets.get(name).rows;
    return data.map((row) => Object.fromEntries(headers.map((header, i) => [header, row[i]])));
  };
  return { request, rows, email, context, sheets };
}

test("Build billing stores the amount and stable key only on a verified Build test record", () => {
  const disabled = fixture();
  assert.equal(disabled.context.apexBuildBillingTest_({ id: 2, mode: "read" }).ok, false);
  assert.equal(disabled.context.apexBuildBillingTest_({ mode: "ready" }).ok, false);
  const { sheets, context, rows } = fixture({ buildBilling: true });
  const vin = "1FTFW1ET3EFA00001";
  const email = "build@example.test";
  const build = mockSheet();
  build.appendRow(["Email", "VIN", "Status"]);
  build.appendRow([email, vin, "Active"]);
  sheets.set("Build Reviews", build);
  const call = (extra) => context.doPost({
    postData: { type: "application/json", contents: JSON.stringify({
      agent: 1, secret: "test-only", action: "buildbillingtest", id: 2, email, vin, ...extra,
    }) },
  });
  assert.equal(call({ mode: "reserve", secret: "wrong" }).ok, false);
  assert.equal(call({ mode: "ready" }).ok, true);
  assert.equal(call({ mode: "reserve", vin: "mismatched" }).ok, false);
  const reservation = call({ mode: "reserve" });
  assert.equal(reservation.record?.key, "test-build-billing-key");
  assert.equal(call({ mode: "bind", key: "stale", customerId: "cus_Test123", premiumCents: 3700 }).ok, false);
  assert.equal(call({ mode: "bind", key: reservation.record.key, customerId: "cus_Test123", premiumCents: 3700 }).ok, true);
  assert.equal(call({ mode: "bind", key: reservation.record.key, customerId: "cus_Another", premiumCents: 6600 }).ok, false);
  assert.equal(rows("Build Reviews")[0]["Test Build Monthly Premium Cents"], 3700);
  assert.equal(sheets.has("Leads"), false);
  assert.equal(sheets.has("Payments"), false);
});

test("saving a Build monthly premium changes only that Build record and billing mode", () => {
  for (const buildBilling of [false, true]) {
    const { context, sheets, rows } = fixture({ buildBilling, liveBilling: !buildBilling });
    context.logRow = () => {};
    const sheet = mockSheet();
    const vin = "1FTFW1ET3EFA00001";
    const email = "example@example.test";
    sheet.appendRow(["Email", "VIN", "Status", "Build Monthly Premium Cents", "Test Build Monthly Premium Cents",
      "Auto Coverage Review", "Build Stripe Customer ID", "Test Build Stripe Customer ID", "Tier Interest"]);
    sheet.appendRow([email, vin, "Active", 4900, 5900, "Requested", "cus_live", "cus_test", "Apex"]);
    sheet.appendRow(["other@example.test", vin, "Active", 7700, 8800]);
    sheets.set("Build Reviews", sheet);
    const autos = mockSheet();
    autos.appendRow(["Monthly Premium"]);
    autos.appendRow(["89.00"]);
    sheets.set("Leads", autos);
    assert.equal(context.agentUpdateBuildReview_(2, { buildMonthlyPremiumCents: 49 }).ok, false);
    assert.equal(context.agentUpdateBuildReview_(4, { buildMonthlyPremiumCents: 6100 }).ok, false);
    assert.equal(context.agentUpdateBuildReview_(2, { buildTier: "Let system recommend" }).ok, false);
    const update = context.agentUpdateBuildReview_(2, { buildMonthlyPremiumCents: 6150, buildTier: "Street Plus" });
    assert.equal(update.premiumSaved, true);
    assert.equal(update.tierSaved, true);
    const [saved, other] = rows("Build Reviews");
    assert.equal(saved["Build Monthly Premium Cents"], buildBilling ? 4900 : 6150);
    assert.equal(saved["Test Build Monthly Premium Cents"], buildBilling ? 6150 : 5900);
    assert.equal(saved["Auto Coverage Review"], "Requested");
    assert.equal(saved["Build Tier"], "Street Plus");
    assert.equal(saved["Tier Interest"], "Apex");
    assert.equal(saved["Build Stripe Customer ID"], "cus_live");
    assert.equal(saved["Test Build Stripe Customer ID"], "cus_test");
    assert.equal(other["Build Monthly Premium Cents"], 7700);
    assert.equal(other["Test Build Monthly Premium Cents"], 8800);
    assert.equal(rows("Leads")[0]["Monthly Premium"], "89.00");
    assert.equal(context.apexBuildBilling_({ id: 2, mode: "read" }, !buildBilling).record.premiumCents, "6150");
    assert.equal(sheets.has("Payments"), false);
    assert.equal(context.agentUpdateBuildReview_(2, { buildMonthlyPremiumCents: "" }).premiumSaved, true);
    assert.equal(context.apexBuildBilling_({ id: 2, mode: "read" }, !buildBilling).record.premiumCents, "");
  }
});

test("the shared Apps Script still dispatches existing payment and auto update requests", () => {
  const { context } = fixture();
  context.agentAppendPaymentHistory_ = (body) => ({ ok: true, invoice: body.stripeInvoiceId });
  context.agentListPaymentsForLead_ = (leadId) => ({ ok: true, leadId });
  context.agentUpdateLead_ = (id, patch) => ({ ok: true, id, patch });
  const post = (body) => context.doPost({
    postData: { type: "application/json", contents: JSON.stringify({ agent: 1, ...body }) },
  });
  const payment = { action: "appendpaymenthistory", stripeInvoiceId: "in_test" };
  assert.equal(post({ ...payment, secret: "outdated" }).ok, false);
  assert.deepEqual(post({ ...payment, secret: "test-only" }), { ok: true, invoice: "in_test" });
  assert.deepEqual(context.doGet({ parameter: { agent: "1", secret: "test-only", action: "listpayments", leadId: "2" } }), { ok: true, leadId: "2" });
  const patch = { stripeSubscriptionId: "sub_test", billingStatus: "active" };
  assert.deepEqual(post({ action: "updatelead", secret: "test-only", id: 2, patch }), { ok: true, id: 2, patch });
});

test("payment history records a paid invoice once across retries and sync, but retains a prior failure", () => {
  const { context, rows } = fixture();
  const row = { timestamp: "2026-12-09T12:00:00Z", leadId: 2, stripeInvoiceId: "in_renewal", amount: "89.00" };
  assert.equal(context.agentAppendPaymentHistory_({ ...row, status: "open", eventType: "invoice.payment_failed" }).ok, true);
  assert.equal(context.agentAppendPaymentHistory_({ ...row, status: "paid", eventType: "invoice.paid" }).duplicate, false);
  assert.equal(context.agentAppendPaymentHistory_({ ...row, status: "paid", eventType: "manual_sync_invoice.paid" }).duplicate, true);
  assert.equal(context.agentAppendPaymentHistory_({ ...row, status: "paid", leadId: 3 }).ok, false);
  const oneTime = { ...row, stripeInvoiceId: "", stripePaymentIntentId: "pi_onetime", status: "paid" };
  assert.equal(context.agentAppendPaymentHistory_(oneTime).duplicate, false);
  assert.equal(context.agentAppendPaymentHistory_(oneTime).duplicate, true);
  assert.equal(rows("Payments").length, 3);
});

test("the live Apps Script stores Build billing separately and refuses test or ambiguous records", () => {
  const { sheets, context, rows } = fixture();
  const vin = "1FTFW1ET3EFA00001", email = "customer@billing.invalid";
  const build = mockSheet();
  build.appendRow(["Email", "VIN", "Status"]);
  build.appendRow([email, vin, "Active"]);
  build.appendRow([email, vin, "Lost"]);
  sheets.set("Build Reviews", build);
  assert.equal(context.apexBuildBillingTest_({ mode: "ready" }).ok, false);
  assert.equal(fixture({ buildBilling: true, liveBilling: true }).context.apexBuildBilling_({ mode: "ready" }, true).ok, false);
  assert.equal(context.apexBuildBilling_({ id: 2, mode: "reserve", email, vin }, true).ok, false);
  build.rows.pop();
  const reservation = context.apexBuildBilling_({ id: 2, mode: "reserve", email, vin }, true);
  assert.ok(reservation.record.key);
  assert.equal(context.apexBuildBilling_({ id: 2, mode: "bind", email, vin, key: reservation.record.key, customerId: "cus_Pilot", premiumCents: 4300 }, true).ok, true);
  assert.equal(rows("Build Reviews")[0]["Build Monthly Premium Cents"], 4300);
  assert.equal(rows("Build Reviews")[0]["Test Build Monthly Premium Cents"], undefined);
  assert.equal(context.agentDeleteBuildReview_(2).ok, false);
});

test("joint intake lands directly in both queues, saves source and sends one receipt", () => {
  const { request, rows, email } = fixture();
  assert.equal(request().ok, true);
  assert.equal(request().ok, true);
  assert.equal(rows("Leads").length, 1);
  assert.equal(rows("Build Reviews").length, 1);
  assert.equal(rows("Leads")[0].Status, "New");
  assert.equal(rows("Build Reviews")[0].Status, "New Build Review");
  assert.equal(rows("Build Reviews")[0].Source, "ad");
  assert.equal(rows("Leads")[0].ZIP, "01234");
  assert.equal(email.filter((message) => message[0] === "example@example.com").length, 1);
});

test("build-only start does not create an auto lead and cannot complete the auto form", () => {
  const { request, rows } = fixture();
  assert.equal(request({ product: "build" }).ok, true);
  assert.equal(rows("Leads").length, 0);
  assert.equal(rows("Build Reviews").length, 1);
  assert.match(request({ operation: "complete", resume: true, kind: "auto" }).issue, /not for that review/);
});

test("resuming updates the exact product without replacing agent status or duplicating rows", () => {
  const { request, rows } = fixture();
  request();
  assert.equal(request({ operation: "load", kind: "auto" }).draft.email, "example@example.com");
  assert.equal(request({ operation: "complete", kind: "auto", resume: true, details: {
    name: "Example", email: "example@example.com", zip: "01234", dob: "1990-01-02", year: "2017", make: "Volvo", model: "S60",
  } }).ok, true);
  assert.equal(rows("Leads").length, 1);
  assert.equal(rows("Leads")[0].DOB, "1990-01-02");
  assert.equal(rows("Leads")[0].Status, "New");
  assert.equal(request({ operation: "load" }).status.auto.canContinue, false);
  assert.equal(request({ operation: "load" }).status.build.canContinue, true);
});

test("agent cross-sell actions add pipeline interest without activating or issuing a policy", () => {
  const { context, request, rows } = fixture();
  request({ product: "auto" });
  context.agentListLeads_ = () => ({ ok: true, rows: [{ id: 2, name: "Example", email: "example@example.com", year: "2017", make: "Volvo", model: "S60" }] });
  context.agentListBuildReviews_ = () => ({ ok: true, rows: [] });
  context.agentAppendActivityLog_ = () => {};
  context.logRow = () => {};
  const build = context.agentCreateBuildFromAuto_(2);
  assert.equal(build.ok, true);
  assert.equal(rows("Build Reviews")[0].Status, "New Build Review");

  context.agentListLeads_ = () => ({ ok: true, rows: [] });
  context.agentListBuildReviews_ = () => ({ ok: true, rows: [{ id: 2, name: "Example", email: "example@example.com", year: "2017", make: "Volvo", model: "S60" }] });
  let update;
  context.agentUpdateLead_ = (_id, patch) => { update = patch; return { ok: true }; };
  context.agentUpdateBuildReview_ = () => ({ ok: true });
  assert.equal(context.agentCreateAutoFromBuild_(2).ok, true);
  assert.equal(update.status, "New");
  assert.equal(update.policyNumber, undefined);
});

test("internal Auto draft payment advances only the uniquely linked policy and never rewrites issued dates", () => {
  const { context, sheets, email } = fixture();
  const leads = mockSheet();
  leads.rows.push(
    ["Status", "Policy Number", "Stripe Customer ID", "Stripe Subscription ID", "Policy Effective Date", "Policy Expiration Date", "Renewal Date"],
    ["Won", "POL-1", "cus_a", "sub_a", "2026-01-02", "2027-01-02", "2027-01-02"],
    ["Won", "POL-2", "cus_a", "sub_b", "2026-02-02", "2027-02-02", "2027-02-02"]
  );
  sheets.set("Leads", leads);
  const request = (subscriptionId, paidAt, secret = "test-only") => context.doPost({
    postData: { type: "application/json", contents: JSON.stringify({
      agent: 1, secret, action: "recordautodraftpayment", customerId: "cus_a", subscriptionId, paidAt,
    }) },
  });
  const feb = Date.parse("2026-02-05T16:00:00Z") / 1000;
  assert.equal(request("sub_a", feb, "wrong").ok, false);
  assert.equal(request("sub_wrong", feb).unlinked, true);
  assert.equal(request("sub_a", feb).updated, true);
  assert.equal(request("sub_a", feb).updated, false);
  assert.equal(request("sub_a", feb - 86400).updated, false);
  assert.deepEqual(leads.rows[1].slice(4, 7), ["2026-01-02", "2027-01-02", "2027-01-02"]);
  assert.equal(JSON.parse(leads.rows[1][7]).paidAt, feb);
  assert.equal(leads.rows[2][7], undefined);
  assert.equal(email.length, 0);
});
