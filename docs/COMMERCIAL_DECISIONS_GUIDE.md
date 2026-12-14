# VOSIVOSI Commercial & Marketplace Policy Decision Guide

> **Purpose:** Before any seller ledger credits, commissions, payout unlocks, mixed-order delivery splits, or refund flows are coded, VOSIVOSI needs clear commercial rules. This guide explains each decision in plain language, compares the practical options, and highlights the operational and financial consequences of each choice.
>
> **Current State:** No commercial rules have been assumed or implemented in code. Customer checkout remains disabled (`customer_checkout = false`).
>
> **Recorded Planning Preferences (NOT yet authorised for implementation):**
>
> - **Commission:** Leaning toward a **flat commission model**; exact rate TBD.
> - **Delivery & Cart Scope:** Leaning toward **single-fulfiller checkout** for initial launch, with potential centralised delivery later.
> - **Seller Earnings / Escrow:** Leaning toward releasing earnings after **verified delivery + 48-hour inspection period**.
> - **Seller Withdrawal Minimum:** **TBD — do not assume `K50` is final** (note: `seller_payout_requests` currently has an older `amount >= 50` constraint from `20261212100210` that must be reviewed and aligned before payouts go live).
> - **Refunds & Returns:** Leaning toward **administrator-controlled refunds with full audit records**; public return policy wording and window remain under review.

---

## Decision 1 — Marketplace Commission Rate (`F-10`)

When a customer buys a **Seller product** (for example, a K1,000 solar inverter sold by an approved seller), how much does VOSIVOSI keep as its marketplace fee (`commission_fee`), and how much goes to the seller?

| Option                                                                                     | How It Works                                                                                                                                            | Pros                                                                                                        | Cons / Risks                                                                                                                                |
| :----------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------ | :---------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------ |
| **Option 1A: Flat commission % across all sellers** _(e.g. 10% or 12%)_                    | Every paid seller order credits `+100%` of product subtotal (`sale_credit`) and deducts `-X%` (`commission_fee`).                                       | Simplest to explain to sellers, audit, and reconcile. Zero disputes over which category an item belongs to. | Tight-margin electronics sellers may feel a high flat % is steep compared to fashion/crafts.                                                |
| **Option 1B: Category-based commission %** _(e.g. 8% electronics/solar, 12% fashion/home)_ | Each row in `public.categories` stores a `commission_bps` rate snapshotted onto `order_items` at checkout.                                              | Fairer across high-ticket vs high-margin categories.                                                        | Slightly more admin configuration; sellers changing a product's category affects fee rate (mitigated because admins moderate all listings). |
| **Option 1C: 0% Introductory Launch Promo (time-boxed)**                                   | Commission is `0%` (or covers only payment gateway processing fee, e.g. 2.5%–3%) during initial seller onboarding, configurable per seller or globally. | Easiest way to attract quality Zambian sellers early.                                                       | VOSIVOSI absorbs payment gateway fees unless a minimum processing fee is charged.                                                           |

**Key Reminder — Payment Gateway Fees:** Mobile money / card gateways (such as Just Tap) charge a processing fee per transaction. Make sure your chosen commission percentage is **higher than** the gateway fee so VOSIVOSI never loses money on seller sales.

---

## Decision 2 — Delivery Operations & Mixed-Order Delivery Fee Split (`F-11`)

A customer's cart can contain:

1. **VOSIVOSI Official Store items only** (`platform`),
2. **One or more Marketplace Seller items** (`seller`), or
3. **A Mixed Cart** containing both VOSIVOSI stock and Marketplace Seller items in the same order.

Right now, an administrator manually issues a single delivery quote (`delivery_fee`) for the order. Who arranges the courier, and who receives the delivery money?

| Option                                                                                        | How It Works                                                                                                                                                                                                                                                   | Pros                                                                                                                                                           | Cons / Risks                                                                                                                           |
| :-------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------- |
| **Option 2A: VOSIVOSI Centrally Arranges Delivery (Platform retains 100% of `delivery_fee`)** | VOSIVOSI coordinates collection/courier for both its own stock and seller items. Sellers only pack the parcel; VOSIVOSI pays the courier. `seller_orders.delivery_fee` is `K0` (sellers are credited only for their product subtotal minus commission).        | **Cleanest accounting & best buyer experience.** Completely eliminates mixed-order split math disputes; sellers cannot pocket delivery money and fail to ship. | VOSIVOSI operations team must coordinate rider pickup from sellers.                                                                    |
| **Option 2B: Each Fulfiller Ships Independently (Admin quotes per-fulfilment fee)**           | Instead of typing one lump-sum `delivery_fee`, the admin enters a delivery fee **per shipment** (e.g. K40 for VOSIVOSI warehouse + K50 for Seller A in Kitwe). The buyer sees the combined K90 delivery quote; Seller A receives K50 to pay their own courier. | Works well when sellers are in different cities (e.g. Copperbelt vs Lusaka) and use their own riders.                                                          | Buyers pay higher delivery on multi-seller carts; if a seller fails to ship, VOSIVOSI must claw back both item price and delivery fee. |
| **Option 2C: Separate Carts / Prevent Mixed Checkout Initially**                              | Buyers check out one seller (or VOSIVOSI Official Store) per order.                                                                                                                                                                                            | Zero multi-origin shipping complexity at launch.                                                                                                               | Extra friction if a shopper wants two items from different sellers at once.                                                            |

---

## Decision 3 — When Seller Earnings Become "Available for Payout" / Escrow (`F-10`)

Once a customer pays for an order, **when** can the seller withdraw that money to Mobile Money or Bank Transfer (subject to your approved minimum withdrawal threshold)?

| Option                                                                                                                | How It Works                                                                                                                                                                                                                   | Pros                                                                                                                             | Cons / Risks                                                                                                                                                                                        |
| :-------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Option 3A: Unlock on Confirmed Delivery + Short Return Window** _(Recommended — e.g. `delivered` + 48 or 72 hours)_ | Money is recorded as **Pending / Held in Escrow** when paid. It moves to **Available Earnings** only after the order is marked `delivered` and no buyer dispute is opened within 48–72 hours (or when Admin clicks "Release"). | **Protects buyers and VOSIVOSI.** Prevents a seller from withdrawing funds before shipping or after sending a faulty/wrong item. | Sellers wait a few days after delivery before cashing out.                                                                                                                                          |
| **Option 3B: Unlock Immediately When Marked `delivered`**                                                             | Earnings stay locked while `confirmed` / `processing` / `shipped`, and unlock as soon as status reaches `delivered`.                                                                                                           | Faster cashflow for honest sellers while still preventing pre-delivery withdrawals.                                              | Because sellers currently click "Mark order delivered" themselves in Seller Centre, a dishonest seller could click "Delivered" early unless delivery requires buyer confirmation or admin sign-off. |
| **Option 3C: Unlock Immediately on Payment (`paid`)**                                                                 | Earnings become withdrawable the moment the buyer pays, before the seller even packs the item.                                                                                                                                 | Fastest seller cashflow.                                                                                                         | **High financial risk:** If the seller is out of stock or never ships, VOSIVOSI has to refund the buyer out of VOSIVOSI's own pocket if the seller already withdrew the payout.                     |

---

## Decision 4 — Cancellations After Payment, Returns & Refunds (`F-19`)

Unpaid orders can already be cancelled safely by the buyer (releasing reserved stock). What happens **after** a buyer has paid?

| Question                           | Option A (Recommended for Launch)                                                                                                           | Option B                                                                |
| :--------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------ | :---------------------------------------------------------------------- |
| **Who can approve a paid refund?** | **VOSIVOSI Super-Admin only** (after verifying item non-delivery or return condition).                                                      | Seller or Admin can trigger refunds directly.                           |
| **Return & inspection window**     | **7 days from delivery** for defective, damaged, or wrong items (unused, original packaging).                                               | All sales final except non-delivery, or 14-day returns.                 |
| **Inventory restocking on refund** | **Explicit Admin checkbox** on refund (_"Restock item?"_ — checked if cancelled before dispatch; unchecked if item was damaged in transit). | Automatic restocking on every refund (risks re-listing a damaged item). |
| **Seller payout payout reference** | Require Admin to enter the **Mobile Money / Bank transaction ID** (`payout_reference`) when marking a seller payout `paid`.                 | Keep optional free-text note.                                           |

---

## Quick Decision Checklist (Reply With Your Choices Whenever Ready)

1. **Commission (`1A` / `1B` / `1C` + exact %):** ___
2. **Delivery & Mixed Carts (`2A` / `2B` / `2C`):** ___
3. **Payout Escrow Timing (`3A` / `3B` / `3C`):** ___
4. **Paid Refunds & Return Window (`4A` / custom):** ___
