# Apex intake and agent workflow rollout

This package is based on GitHub main at 3b67c58. It updates customer intake, request status, and agent workflow. The Apps Script file carries forward the local address, card, and PDF fixes.

Stripe routes, payment buttons, and Auto payment history actions keep their existing behavior. This release does not add Build billing, change premiums from quotes, or migrate subscriptions. Do not replace any Stripe files or change Stripe keys, webhook settings, or prices.

## Test before replacing production

1. Use a non-production branch, a Vercel Preview, and a copy of the Google Sheet and its Apps Script project. Use test-only credentials, customer details, and Stripe test mode. Do not let the preview write to production systems.
2. Submit build only, auto only, and both (with email and callback-only examples). Confirm the right pipeline tabs, one receipt per request, no SMS opt-in when unchecked, and no active customer record. Resume a detailed review from the saved status link and confirm it updates the original row.
3. From the agent pipeline, add interest in another product, quote one selected record, and carry an approved quote into setup. Confirm only the chosen product changes stage and activation opens its profile. Exercise phone-only and two vehicles for one contact.
4. In Stripe test mode, check the existing Auto checkout, monthly billing, and payment-history update. With a profile that has more than one Auto record, confirm switching the coverage selector does not change the original billing record. Do not submit a real charge to test this release.

## Publish

1. Back up the current Google Sheet, deployed Apps Script version, and website release. In Vercel Production, confirm that DATABASE_URL still points to the existing employee and quote database. Keep the current working Apps Script URL. The existing Stripe webhook's Sheets callback reads APPSCRIPT_AGENT_WEBHOOK_URL or APPSCRIPT_WEBHOOK_URL, not APPSCRIPT_AGENT_URL; verify that at least one of the first two points to the existing working /exec URL.
2. Rotate the old Apps Script credential, which was hard-coded in Git history. Generate a new random value privately. Set it as the Apps Script project property AGENT_BACKEND_SECRET and set the identical value as the Vercel Production environment variable AGENT_BACKEND_SECRET. Do not upload the value to GitHub. Coordinate this switch with the two deployments during a quiet window: agent calls and payment-history updates can fail while the credentials differ.
3. Replace only Code.gs in the existing Google Apps Script project with the packaged apps-script/Code.gs. Leave the other scripts, including the live Stripe helpers, and project permissions in place. Under Deploy > Manage deployments, edit the existing web app and deploy a new version. Keep its /exec URL. Opening that URL should report version 2026-12-02-interest-intake-v1.
4. Merge the verified website files into the production branch on GitHub, preserving their relative paths. Deploy on Vercel with the new Production credential. Confirm both deployments are active, submit a controlled intake, sign in to verify its pipeline record, and check that a known Auto customer's payment history still loads without placing a charge.

The new request links act as private access keys. The short APX reference is for internal lookup and support; it is not sufficient to reopen a request. Existing requests still use the old status lookup. No image or document uploads were added to the new intake. Stripe checkout remains agent initiated; the site does not email or text a payment link.
