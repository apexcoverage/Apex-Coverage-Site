# Apex separate billing preview

**Upload this change set to a preview branch only. Do not merge it into the live branch.** Build billing is blocked on Vercel Production and refuses live Stripe keys. This package does not migrate any subscriptions or enable real payments.

The agent opens one monthly checkout per plan. Checkout collects that plan's first payment and starts its recurring billing. The Auto one-time charge stays separate. Build-only checkout does not require an Auto premium. Plans with a matching confirmed email can use one Stripe customer, but have their own amounts, subscription IDs, invoices, and renewal dates. Build Checkout also requires an active test Build record and its VIN.

## Before testing the buttons

- Use the existing Stripe test environment and a separate Vercel Preview. In Preview only, set `NEXT_PUBLIC_APEX_BUILD_BILLING_TEST=1`, `STRIPE_SECRET_KEY` to the secret test API key, and `STRIPE_WEBHOOK_SECRET` to the signing secret for the test endpoint targeting the preview's `/api/stripe/webhook`. Keep all Production values unchanged.
- Use a separate test Google Sheet with fake customers and a separate Apps Script web app. Replace only its `Code.gs` with the file in this package. Leave the existing helper scripts in place. In that test Apps Script project, set the Script Property `APEX_BUILD_BILLING_TEST=1` and the test `AGENT_BACKEND_SECRET`. Use that same secret and the test web app's `/exec` URL as `AGENT_BACKEND_SECRET` and `APPSCRIPT_AGENT_WEBHOOK_URL` in Vercel Preview only. Do not enable that property on the live Sheet.
- The preview needs an employee sign-in that works and must be able to receive signed Stripe events at its webhook. Do not point the live Stripe webhooks at the preview.

## Checks to run together

1. In a test Build-only profile, enter a Build monthly premium and complete Stripe test checkout. Confirm that Stripe creates one Build subscription and that the invoice appears only in Build billing.
2. Add an Auto plan for the same test customer on a different day. Enter a different amount and complete Auto checkout. Confirm the same Stripe customer has two subscriptions with independent amounts and renewal dates.
3. Repeat for Auto first, then Build. Check that clicking Build checkout twice reopens the pending checkout, and an active Build plan cannot start a second subscription from the same record.
4. Confirm Auto payment sync never imports a Build invoice. Cancel Build at period end while leaving Auto active. Do not use real card details.

Local regression tests use simulated Stripe responses. A Stripe preview checkout is a separate verification step, not something the upload by itself performs.
