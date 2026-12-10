# Live Auto and Build billing release

This replaces the pilot rollout. No new Vercel variables, Stripe credentials, webhook destinations, or rollout branches are needed.

1. Back up the live Apps Script. Replace only `Code.gs` with this release's full file and deploy a new version of the existing web app. Keep the same URL, connection secret, and other script files. Confirm the URL reports `2026-12-10-separate-billing-v1`.
2. Upload these files to `main`, keeping their directories. In GitHub, update `apps-script/Code.gs` too so the repository matches the deployed script. Wait for the normal Vercel production deployment.
3. On the live site, open the existing Build-only and combined customer profiles. Check that each shows its existing billing and does not prompt for another first payment. No payment action is needed for this check.

Existing Stripe subscriptions are not migrated, split, canceled, or charged during setup or deployment. The site uses the saved Stripe links and customer email to show the current billing. Existing monthly plans are classified from existing active coverage. Newly activated coverage is tracked separately so adding a plan does not reclassify a prior monthly payment. If the Stripe link is missing or ambiguous, the dashboard asks for review instead of starting another checkout.
