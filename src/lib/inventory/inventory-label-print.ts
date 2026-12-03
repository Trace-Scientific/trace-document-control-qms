import { createHash } from "node:crypto";
import QRCode from "qrcode";
import type { IssuedInventoryLabel } from "./inventory-workspace";
import { lotStatusLabels } from "./lot-register";

const printScript = "document.getElementById('print-label').addEventListener('click', () => window.print());";
const printScriptHash = createHash("sha256").update(printScript).digest("base64");

export const inventoryLabelPrintCsp = `default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'sha256-${printScriptHash}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;

function escapeHtml(value: string) {
  const entities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  return value.replace(/[&<>"']/g, character => entities[character]);
}

export async function renderInventoryLabelPrint(record: IssuedInventoryLabel) {
  const label = record.labelPayload;
  const code = await QRCode.toString([{ data: Buffer.from(label.barcodeValue, "utf8"), mode: "byte" }], {
    type: "svg", margin: 4, errorCorrectionLevel: "M",
  });
  const image = Buffer.from(code, "utf8").toString("base64");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Inventory lot label | Trace QMS</title>
  <style>
    body { margin: 1rem; color: #111; background: #fff; font: 100% system-ui, sans-serif; }
    main { display: flex; flex-wrap: wrap; align-items: start; gap: 1rem; max-width: 32rem; }
    img { width: 36mm; height: 36mm; flex: none; }
    section { flex: 1; min-width: 10rem; overflow-wrap: anywhere; }
    h1 { font-size: 1.2rem; margin: 0; }
    p { margin: .35rem 0; }
    .value { white-space: pre-wrap; }
    .reference { font-size: .75rem; }
    @media print { body { margin: 0; } main { break-inside: avoid; } .controls { display: none; } }
  </style>
</head>
<body>
  <main>
    <img src="data:image/svg+xml;base64,${image}" alt="QR code for the assigned lot barcode">
    <section>
      <h1>Lot ${escapeHtml(label.lotNumber)}</h1>
      <p>${escapeHtml(label.materialNumber)} · ${escapeHtml(label.materialName)}</p>
      <p>Barcode <strong class="value">${escapeHtml(label.barcodeValue)}</strong></p>
      <p>Status at issuance ${escapeHtml(lotStatusLabels[label.status])}</p>
      <p>Expiration ${escapeHtml(label.expirationDate ?? "None recorded")}</p>
      <p class="reference">Issued (UTC) ${escapeHtml(record.issuedAt.slice(0, 19).replace("T", " "))}</p>
      <p class="reference">Issuance ID ${escapeHtml(record.id)}</p>
    </section>
  </main>
  <p class="controls"><button id="print-label" type="button">Print or save as PDF</button></p>
  <script>${printScript}</script>
</body>
</html>`;
}
