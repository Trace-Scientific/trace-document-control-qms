# Prompt 052 — Inventory Workspace and Governed Labels

## Scope
Add operational inventory analytics and governed lot-label issuance without weakening the append-only inventory ledger or lot identity controls.

## Controls
- inventory.read users can retrieve tenant-scoped operational summary metrics;
- workspace metrics are derived from governed materials, lots, balances, reservations, low-stock events, and recall-impact evidence;
- label issuance requires inventory.manage;
- labels can only be issued for a lot with an assigned governed barcode;
- every label issuance records append-only evidence containing the exact barcode, material identity, lot number, status, expiration date, issuer, and timestamp;
- label issuance appends audit history and does not mutate the underlying lot identity or barcode assignment.

## Boundary
Procurement and supplier ordering remain the final Prompt 052 bounded-context slice. Physical printer integration remains an external delivery concern; this slice produces the governed label payload and issuance evidence that a printer adapter can consume.

## Inventory workspace

Open **Laboratory operations → Inventory** with `inventory.read` to browse the material catalog and search lots by lot number, material number, or material name. Search can be combined with material and status filters. The register displays recorded status and quantity received. Quantity on hand continues to come from the inventory ledger.

Users who also have `inventory.manage` can register materials and record receipts against active materials. The receipt form records the lot number, receipt date, optional expiration date, optional quantity and unit, and optional site and department. Active departments are filtered by the selected active site. When the site is blank, active departments without a site can be selected. The lot register shows the recorded location and can filter by site, including historical sites and lots with no site assigned.

From **Material catalog**, choose **Receive lot** on an active material to open the receipt form with that material selected. If receipt details are already entered for a different material, the form keeps the current entries and asks staff to review them before changing the material.

Use **Search materials** in the catalog to find a material by number, name, manufacturer, or catalog number. The search includes active and inactive materials. Clear the search field to see the full catalog.

Choose **View lots** on an active or inactive material to open the lot register filtered to that material. Use the register filters to narrow the results further. Returning to **Material catalog** keeps the catalog search.

Managers can attach supporting files through the Inventory evidence picker. New lots enter **Received** status. The receipt service validates the location and records it in the receipt audit event. A receipt with a positive quantity posts stock at that recorded location when the lot is accepted with a governed acceptance certificate.

Use **Barcode (optional)** in **Receive lot** to assign a barcode as part of the receipt. A scanner can fill the field, and staff submit the receipt using the **Record receipt** button. The receipt and barcode assignment are recorded together with both audit events. If the barcode is already in use in the tenant, the receipt is rejected and the form remains available for correction.

If a connection or server error leaves the receipt unconfirmed, choose **Check receipt** before resubmitting. Trace QMS looks up the submitted material and exact lot number. A matching record opens in the register for review. If the check finds nothing, the original form entries are still available. The check makes no inventory changes.

After recording a receipt, choose **View received lot** to open the exact lot from the confirmation. This also works for backdated receipts and lots without a barcode. Use the lot’s existing review, stock, evidence, or label actions, or clear the filters to return to the full register.

Choose **Open lot label** in the receipt confirmation to open the label panel for that same lot. Staff can assign a barcode if needed or explicitly issue a label when a barcode is already assigned. Opening the panel does not create a barcode assignment or label issuance.

Use **Receipt department** to filter by the department recorded on the lot, including inactive departments and lots without a department. Combine it with **Receipt site** to match both values as recorded at receipt.

Use **Clear lot filters** to return to the first page of the unfiltered register. Saving a receipt also clears all lot filters so a previous search or filter does not hide the new receipt.

Use **Expiration date** to find lots past their recorded expiration, expiring from today through 30 days ahead (inclusive, using UTC dates), or missing an expiration date. This filter combines with the other register filters and resets pagination. It reads the recorded dates independently of the disposition status and makes no inventory changes.

Choose **Review received lot** from the receipt confirmation or **Review lot** from the register to open the disposition form. To accept a lot, choose **Accepted**. If the lot needs a certificate, select an available evidence file and enter the acceptance reason. The reason also becomes the certificate summary. Trace QMS saves the certificate, lot disposition, receipt posting, and audit events in a single transaction. When the lot already has a certificate, the review uses the existing record.

**Disposition history** shows each recorded status change, its reason, UTC timestamp, and the user or automated process that recorded it. Saving a disposition opens the newest history for that lot. Use **Older changes** to browse past the first 50 records.

**View certificate** opens the recorded summary, reviewer, and time for the selected lot. **Download acceptance evidence** retrieves the certificate attachment using the same permission and integrity checks as receipt evidence. The download audit entry references both the lot and its certificate.

Inventory managers can open **Lot label** from the register and assign a barcode to an unassigned lot. Choose **Issue label** to record an issuance and view its barcode, material, lot, status, expiration date, UTC timestamp, and issuance ID. The server rejects duplicate barcodes within the tenant, prevents this screen from replacing a barcode assigned by another operator, and validates the displayed barcode before issuing. Barcode assignment and label issuance each have their own audit event.

After issuance, choose **Open printable label**, then **Print or save as PDF**. The printable view displays the saved issuance and a QR code containing the exact assigned barcode value. Opening the view records an audit event without creating another issuance. Use a QR-capable scanner and the browser’s print dialog. Dedicated label-printer integration is separate.

To reopen an earlier issuance, choose **Lot label → Label history** and open the printable label from its row. History shows the issuer, UTC time, saved barcode, and status at issuance. It is limited to the selected lot and shows the newest 25 entries first, with older pages available. Reprinting uses the historical issuance and does not create another issuance.

Staff with Inventory read access can use **Find lot by barcode** with a scanner that types the decoded value, or enter it manually. The register refreshes and shows the exact matching lot. Barcode matching is case sensitive. **Clear lot filters** or changing a regular filter returns to the register search.

**Download evidence** in the lot register serves the available attachment linked to the selected lot. The endpoint requires `inventory.read` and matches both the lot and the file to the current tenant. Files with verified Inventory upload provenance can be downloaded with `inventory.read`. Legacy attachments without that provenance also require `document.read`. The server verifies the stored checksum and records a download audit event linked to the lot before releasing the file.

## Stock transactions

From the lot register, **View stock** opens stock balances for that exact lot across all recorded locations. Staff can open location-specific history from those rows and return to the same lot register filters and page.

Inventory managers open **Record usage / adjustment** on the exact stock balance row. The form shows the lot, location, unit, and current on-hand quantity. An empty balance offers only an increase. Consumption and decreases require enough stock at that location, and every transaction requires a reason. The existing transaction service validates the lot and balance and writes the ledger and audit records together.

Staff with inventory read access can open **View history** from a stock balance. Ledger entries are shown newest first, 50 at a time, for that lot and exact site and department. **Older transactions** and **Newer transactions** let staff review earlier entries without leaving the balance. Saving a stock transaction opens the latest history so staff can confirm the entry in place. The view includes the recorded reason and actor and uses the existing append-only ledger.

Staff can narrow stock history by transaction type or either date bound. Dates are inclusive UTC calendar dates. Applying or clearing filters returns to the first page.

### Evidence selection for lot receipts and acceptance

The picker and attachment writes use the same tenant-scoped evidence rules. Inventory uploads require an upload audit event with the file's current SHA-256 digest. Reuse of older evidence already linked to an Inventory receipt or acceptance certificate also requires organization-wide `document.read`. Only files marked `AVAILABLE` can be attached. The write transaction holds a shared lock on the file row while recording the link to guard against a concurrent scan-state change. Existing certificate and receipt download permissions continue to apply.

## Inventory calendar dates

Receiving stores the receipt date and expiration date as calendar dates. The lot register, issued label and label audit use that stored date. Automatic evaluation expires an accepted lot after the end of its expiration day in UTC. Low-stock escalations target active inventory managers with access to the alert's organization or location.
