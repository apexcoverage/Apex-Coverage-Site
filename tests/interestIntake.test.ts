import test from "node:test";
import assert from "node:assert/strict";
import { cleanInterest, interestError, requestHref, tokenFromHash } from "../lib/interestIntake";
import { autoLeadInput, buildLeadInput, parseQuoteLead } from "../lib/quotes/leadInput";
import { EMPTY_AUTO_QUOTE_INPUT, EMPTY_MODIFIED_VEHICLE_QUOTE_INPUT } from "../lib/quotes/options";
import { coverageStage, sameRequestVehicle } from "../lib/agentLifecycle";

test("short intake needs one contact method, not SMS consent or vehicle details", () => {
  const contact = { name: "Example", zip: "01234", email: "example@example.com" };
  assert.equal(interestError(cleanInterest(contact)), "");
  assert.equal(interestError(cleanInterest({ ...contact, email: "", phone: "+1 (555) 123-4567" })), "");
  assert.match(interestError(cleanInterest({ ...contact, consent: true })), /mobile number/);
  assert.match(interestError(cleanInterest({ ...contact, zip: "012345" })), /ZIP/);
});

test("auto review keeps DOB and validates real dates", () => {
  const input = { name: "Example", zip: "01234", email: "example@example.com", year: "2017", make: "Volvo", model: "S60" };
  assert.match(interestError(cleanInterest(input), "auto"), /date of birth/);
  assert.match(interestError(cleanInterest({ ...input, dob: "2000-02-30" }), "auto"), /date of birth/);
  assert.equal(interestError(cleanInterest({ ...input, dob: "2000-02-29" }), "auto"), "");
});

test("private request tokens stay in link fragments", () => {
  const token = "12345678-1234-4123-a234-123456789123";
  const link = new URL(requestHref("/status", token), "https://example.com");
  assert.equal(link.search, "");
  assert.equal(tokenFromHash(link.hash), token);
  assert.equal(tokenFromHash("#request=APX-12345678"), "");
});

test("quote prefill uses the selected record and does not turn a range into a known amount", () => {
  assert.deepEqual(parseQuoteLead("build-4"), { kind: "build", id: 4 });
  assert.equal(parseQuoteLead("auto-0"), undefined);
  const row = { name: "Apex test", year: "2017", make: "Volvo", model: "S60", partsValue: "5000-10000" };
  const auto = autoLeadInput(EMPTY_AUTO_QUOTE_INPUT, row);
  assert.equal(auto.vehicles[0].model, "S60");
  assert.equal(auto.gender, "");
  const build = buildLeadInput(EMPTY_MODIFIED_VEHICLE_QUOTE_INPUT, row);
  assert.equal(build.modifications.partsValue, "");
  assert.match(build.notes, /5000-10000/);
});

test("new interest remains in pipeline and unrelated vehicles are distinct", () => {
  assert.equal(coverageStage("auto", "New"), "pipeline");
  assert.equal(coverageStage("build", "New Build Review"), "pipeline");
  assert.equal(coverageStage("build", "Onboarding"), "onboarding");
  assert.equal(sameRequestVehicle({ year: "2020", make: "Ford", model: "Focus" }, { year: "2020", make: "Ford", model: "Mustang" }), false);
});
