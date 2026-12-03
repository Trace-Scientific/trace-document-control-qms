# Prompt 052 — Transfers and Receipt Posting

## Scope
Extend governed inventory transactions with automatic receipt-to-stock posting and atomic location-to-location transfers.

## Controls
- accepting a received lot automatically posts its recorded received quantity to the lot's governed site/department balance exactly once;
- receipt posting creates append-only `RECEIPT` transaction evidence and audit history;
- `MaterialLot.receiptPostedAt` records completion of the posting boundary;
- transfers require an ACCEPTED, non-expired lot and sufficient source stock;
- source and destination must differ;
- active same-tenant location validation applies to both transfer endpoints;
- source decrement, destination increment, paired `TRANSFER_OUT`/`TRANSFER_IN` ledger entries, and audit evidence commit atomically;
- transfer keys bind paired ledger entries and prevent duplicate directional posting;
- unit-of-measure consistency is enforced at both locations;
- negative source stock is impossible.

## Inventory workspace

Inventory managers choose **Transfer stock** from an available stock balance. The form uses that balance's lot, source site, department, and unit. The manager selects a different destination and records the quantity and reason. The request uses the governed transfer service, and the workspace reloads both balances and opens the source transaction history. If the outcome cannot be confirmed, the workspace opens that same history for verification before another transfer is attempted.

Transfer entries show the other location and link to its recent history for the same lot. The link comes from the opposite ledger entry with the same transfer key, lot, and tenant. Historical records without a matching entry remain visible.

## Boundary
Barcode scanning, reservations/allocation, low-stock thresholds, expiration/recall automation, equipment-to-lot traceability, inventory analytics, certificates/acceptance detail, and procurement remain subsequent Prompt 052 slices.
