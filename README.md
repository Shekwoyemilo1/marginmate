# MarginMate 2.0 — Nigeria storefront and order-link build

This package extends the existing MarginMate Supabase project. It keeps the current dashboard and adds:

- A private vendor shop setup page (`store-admin.html`)
- A public individual shop page with cart and guest checkout (`shop.html`)
- A public opt-in marketplace (`marketplace.html`)
- Vendor order management (`orders.html`)
- Customer order history for signed-in customers (`my-orders.html`)
- Supabase Edge Functions for public catalog reads, secure order creation and Paystack verification/webhooks
- An additive SQL migration for storefronts, order items, payments, events, stock and RLS

## Architecture decisions

- Each vendor has one unique slug and shareable shop URL.
- Marketplace listing is optional; vendors can keep their shop link private.
- Guest checkout is supported. Customers can also sign in or create a Supabase account on the shop page; signed-in orders are associated with that account.
- Payment methods: Paystack, bank transfer and cash on delivery.
- The browser never writes an order directly. `create-order` calls a server-side SQL function that validates published products, re-reads prices from the database, locks stock rows, reserves inventory and writes order snapshots atomically.
- Product costs are not returned by the public catalog function.
- Cancelled orders restore reserved stock. Delivered orders cannot be cancelled; handle returns/refunds as a separate workflow. Pending or paid Paystack orders cannot be cancelled until the payment is resolved/refunded, avoiding a paid-but-cancelled order state.

## Important before running the migration

The previous MarginMate MVP displayed USD. The Nigeria launch build displays NGN. Existing numeric product prices and monthly goals are **not automatically converted**. Review and re-enter/update existing values as naira before relying on reports. Do not use a guessed exchange rate.

The new `stock_quantity` column defaults to zero and products are unpublished by default. This is intentional: a vendor must set real stock and explicitly publish each item before it appears publicly.

## 1. Apply the database migration

1. Open the existing MarginMate Supabase project.
2. Open **SQL Editor**.
3. Run `supabase/migrations/20261227_storefront_orders.sql`.
4. Check the output for errors. Do not proceed if the migration did not complete.

This migration is additive and keeps the existing `products` and `user_settings` tables. It adds `storefronts`, `orders`, `order_items`, `payments`, and `order_events`, plus RLS policies and the atomic checkout function.

## 2. Deploy Edge Functions

Install and log in to the Supabase CLI, link the existing project, then run from this folder:

```bash
supabase link --project-ref YOUR_PROJECT_REF
supabase functions deploy public-storefront --no-verify-jwt
supabase functions deploy create-order --no-verify-jwt
supabase functions deploy verify-payment --no-verify-jwt
supabase functions deploy paystack-webhook --no-verify-jwt
```

These functions are deployed without the platform JWT gate because public guests must be able to browse and submit orders. The functions still validate inputs; `create-order` associates a customer account only when a valid bearer token is supplied. Add rate limiting/CAPTCHA and restrict CORS to the production domain before a public commercial launch.

Supabase provides `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` to Edge Functions. Never copy the service-role key into `config.js` or any browser file.

## 3. Configure Paystack

Paystack is routed to each vendor's Paystack subaccount. A single platform secret without a vendor subaccount would collect funds into the platform account, so the implementation refuses Paystack checkout until a verified subaccount code is saved for that vendor. Create/onboard each vendor subaccount under the platform's Paystack account and enter its `ACCT_...` code in the vendor shop settings. This requires vendor identity/bank verification and the correct Paystack product/account permissions.

For a test launch, configure Paystack test keys first:

```bash
supabase secrets set PAYSTACK_SECRET_KEY=sk_test_REPLACE_ME PUBLIC_APP_URL=https://YOUR-GITHUB-USERNAME.github.io/YOUR-REPOSITORY
```

Use your actual deployed base URL. The `PUBLIC_APP_URL` must not end with a slash. Configure the Paystack webhook URL in the Paystack dashboard as:

```text
https://YOUR_PROJECT_REF.supabase.co/functions/v1/paystack-webhook
```

Do not use a live Paystack secret until test transactions, webhook verification and refund handling have been checked. Bank transfer and cash on delivery can be tested without Paystack secrets.

## 4. Publish the web files

Keep the existing `config.js` with the existing Supabase project URL and public anon/publishable key. Never replace it with a service-role key.

Upload these files to the same GitHub Pages root as the current app:

- `index.html`
- `config.js`
- `store-admin.html`
- `shop.html`
- `marketplace.html`
- `orders.html`
- `my-orders.html`

The existing app's sign-in page uses the existing Supabase Auth project. The store admin and order pages use the same browser session.

## 5. Pilot test checklist

Use two separate vendor accounts and a separate customer account:

1. Vendor A creates a shop, sets a unique slug and publishes it.
2. Vendor A sets product stock, description and image, then publishes one product.
3. Open the shop link in a private browser window and confirm only public product details appear.
4. Place a guest cash-on-delivery order. Confirm it appears in Vendor A's orders.
5. Place a bank-transfer order and check the displayed transfer details.
6. Sign in/create a customer account and place another order. Confirm it appears in `my-orders.html`.
7. Place a Paystack test order. Confirm the return page verifies the payment and the webhook also updates the payment status.
8. Confirm stock decreases when an order is placed and is restored if the vendor cancels it.
9. Confirm Vendor B cannot see Vendor A's orders, products or storefront settings.
10. Try a forged product ID, forged price, negative quantity, repeated request ID and out-of-stock product. Server-side validation must reject invalid requests and return the same order for a repeated request ID.
11. Confirm cancelled orders cannot be reopened and delivered orders cannot be cancelled.

## Known pilot limitations / next hardening tasks

- This is a first implementation, not a production certification. Run the SQL and function tests in the actual project before onboarding real vendors.
- Add rate limiting, bot protection/CAPTCHA and stricter CORS allowlisting before public marketing.
- Add payment reconciliation, refunds/returns, order expiry for unpaid reservations and a scheduled stock-release process.
- Add product image uploads through Supabase Storage rather than relying only on external image URLs.
- Add customer order lookup for guest customers using a secure, non-enumerable token; the current `my-orders.html` is for account-linked orders.
- Add transactional email/SMS notifications after the order lifecycle is validated.
- Review Nigeria tax, consumer protection, privacy and data-retention requirements before commercial launch.

## Currency and profit note

The order stores a price/cost snapshot for each line. Revenue is not the same as profit. Paystack, delivery, packaging, returns, discounts and other expenses need to be recorded accurately before a vendor should treat the dashboard's product margin estimate as net profit. This first storefront build records item cost snapshots and customer-paid delivery fees; it does not yet model courier cost or all operating overheads.
