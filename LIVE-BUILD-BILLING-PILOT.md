# Live Build billing pilot

This release contains the tested billing code and enables live Build billing only through explicit settings. Do not merge the preview branch directly or copy its Stripe keys, bypass URL, employee accounts, or test data to Production. Existing Auto checkout remains available, with Build invoices excluded from Auto once live routing is on.

## Stage 1: release with Build checkout off

1. Back up the live Sheet and its deployed Apps Script version. In the **live** Apps Script project, replace only `Code.gs`. Keep every other script, the agent secret, and the existing web app URL. Deploy a new version of that existing web app and confirm its health response reports `2026-12-09-billing-pilot-v1`. Do not add `APEX_BUILD_BILLING_TEST` to the live script.
2. Upload this release's website files to a new branch off `main`, review the diff, and merge that branch for production. Leave all new flags unset. Do not upload secrets or change the live Stripe key, webhook signing secret, or destination.
3. Check that employees can sign in and open an existing Auto customer's payment history. In Stripe Live Mode, verify that the existing production webhook is pointing at the live site and that recent deliveries succeeded. Verify without placing a new charge. Stop here if the existing Auto workflow does not check out.

## Stage 2: one approved existing Auto customer

1. Choose one active Build plan whose customer already has a verified, active Auto subscription with the **same live Stripe customer**. Confirm the email, VIN, Stripe customer ID, and approved monthly Build amount privately. The Auto subscription must already be saved and match that Auto record in Stripe. This first rollout does not enroll a Build-only customer in live billing.
2. In the live Apps Script project, set the script property `APEX_BUILD_BILLING_LIVE=1`. In Vercel **Production only**, set `APEX_BUILD_BILLING_LIVE=1` and `NEXT_PUBLIC_APEX_BUILD_BILLING_LIVE=1`. Set `APEX_BUILD_BILLING_PILOT` as a Secret containing a single JSON object with fields `email`, `vin`, `stripeCustomerId`, and `monthlyPremium` (USD decimal string). Keep `APEX_BUILD_BILLING_PILOT_CHECKOUT` unset until the pilot profile displays the right plan and amount with checkout disabled. Redeploy Production to apply the settings.
3. After confirming that profile and that Build billing is unavailable on an unrelated profile, set `APEX_BUILD_BILLING_PILOT_CHECKOUT=1` in Production and redeploy. An admin or manager must confirm and open checkout. Completing it collects the first real Build payment and starts its own monthly subscription. Verify one Stripe customer has two distinct subscriptions, that incoming invoices stay separate, and that the original Auto amount and renewal timing are unchanged.

## Pause without disrupting current billing

Set `APEX_BUILD_BILLING_PILOT_CHECKOUT=0` in Production and redeploy. That blocks opening new pilot checkouts. Any Stripe Checkout session already open must be reviewed separately in Stripe. Leave both live routing flags and the Apps Script property on so existing Build payments still stay out of Auto and agents can manage the current Build plan. Do not delete an enrolled Build record or roll back to code that does not recognize Build Stripe events while a live Build subscription remains.
