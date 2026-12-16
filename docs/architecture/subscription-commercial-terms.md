# Versioned Subscription Commercial Terms

Status: commercial-packaging foundation slice.

## Purpose

Represent business-approved subscription terms on immutable plan versions instead of embedding public prices or user allowances in application code.

## Fields

Each `PlanVersion` may define while DRAFT:

- billing cadence: MONTHLY, ANNUAL, or CUSTOM;
- ISO-style three-letter currency;
- base subscription amount in minor currency units;
- included full-user count;
- optional additional full-user rate;
- optional storage allowance in GiB; and
- structured commercial metadata for approved terms that do not warrant first-class fields yet.

A plan version cannot be activated until cadence, currency, base amount, and included full-user count are present.

## Grandfathering

A `Subscription` references a specific activated `PlanVersion`. Activated plan versions are already immutable. Therefore an existing subscription can remain on its contracted plan version while a later version carries new pricing or allowances.

Changing the customer plan uses the existing governed subscription-transition path and preserves append-only `SubscriptionChange` history.

## Customer onboarding

In Customers, a platform user with organization management permission can move a prospect to `ONBOARDING` by recording a reason. Once a laboratory organization is linked, a platform user with subscription management permission can select the customer and an active plan version in Subscriptions & entitlements. The new subscription starts in `PENDING`. Customer status, laboratory activation, and subscription activation have their own controls.

The subscription setup form inherits the selected plan terms by default. The operator can opt into customer-specific terms and enter a reason before creating the pending subscription. The customer subscription record shows available status actions with an in-place reason field. A rejected save preserves form input. An uncertain save requires a refresh so the operator can check the subscription list before retrying.

## Approved Trace QMS packages

In the product catalog, apply Essential, Professional, or Enterprise pricing to a draft plan version. Monthly billing saves the complete monthly package amount. Annual prepayment saves the discounted annual amount. The version records the approved price schedule, package modules, whole-tier named-user rates, extra-site rate, and one-time setup amount. The existing subscription base amount remains the recurring charge for one billing period. The tier schedule does not imply a flat additional-seat rate.

Release each catalog feature through its explicit activation action and include the matching feature keys in the draft. Package activation requires exactly the approved module keys, each from an active feature for the plan's product, and still needs a recorded business approval. A feature already enabled on an active version cannot be activated retroactively. Existing subscriptions keep their assigned plan version.

**Custom quote** uses the same approved rate schedule with selected modules, 1–500 named users, and additional sites. The current user tier sets the rate for all named users. Document Control is included in every custom quote. The draft records the inputs and computed recurring amount so an operator can reopen the selection. Custom onboarding fees and configurations above 500 users need a separately approved quote. Activation requires the selected modules and the same explicit business approval used for fixed packages.

## Use an approved proposal for a subscription

Choose **Use in subscription** from an approved commercial proposal, select the matching customer and an active plan version with exactly the quoted modules, and record a reason. The pending subscription uses the approved recurring price, billing cadence, and named-user count. Its 12-month term starts on the effective start date. Setup pricing stays in the proposal and its source audit record.

The subscription stores the proposal ID, and the creation audit records its approved revision and price schedule. Each approved proposal can be used once. The proposal link and selected plan version are fixed for that subscription. Subscription activation remains a separate action.

## Boundaries

Commercial terms do not alter tenant RBAC, signatures, regulated records, or historical QMS data. Feature entitlements remain a separate commercial layer resolved through plan features and effective-dated overrides.

No Starter/Professional/Business/Enterprise price is hard-coded by this slice. Public pricing remains configurable and subject to business approval.

## Validation focus

Automated coverage verifies cadence and pricing fields, non-negative values, activation prerequisites, draft-only mutation, platform audit evidence, and absence of hard-coded public price targets.
