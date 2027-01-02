"use client";

import { type FormEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { InventoryBalanceRecord, MaterialLotStatus } from "@/lib/inventory/inventory";
import { type CatalogMaterial, type LotBarcodeMatch, type LotExpirationFilter, type RegisterLot, filterLotRegister, receiptDispositionOptions, lotStatusLabels } from "@/lib/inventory/lot-register";
import { availableReceiptDepartments, type ReceiptLocations } from "@/lib/inventory/receipt-locations";
import { stockAvailabilityLabel } from "@/lib/inventory/stock-availability";
import { GovernedEvidenceFilePicker } from "./governed-evidence-file-picker";
import { EvidenceDownloadButton } from "./evidence-download-button";
import { InventoryAcceptanceCertificate } from "./inventory-acceptance-certificate";
import { InventoryLotAccountability } from "./inventory-lot-accountability";
import { InventoryLotDispositionHistory } from "./inventory-lot-disposition-history";
import { InventoryLotLabel } from "./inventory-lot-label";
import { InventoryStockHistory } from "./inventory-stock-history";
import type { StockLocation } from "@/lib/inventory/stock-history";
import { InventoryStockTransfer, type StockTransferDestination } from "./inventory-stock-transfer";

const pageSize = 25;
const materialsUrl = "/api/inventory/materials";
const lotsUrl = "/api/inventory/lots";
const lotRecordHeadings = { certificate: "lot-acceptance-certificate", history: "lot-disposition-history", label: "lot-label-heading", accountability: "lot-accountability-heading" };
type LotRecordPanel = { lotId: string; kind: keyof typeof lotRecordHeadings };

const defaultLotFilters = {
  query: "",
  status: "" as MaterialLotStatus | "",
  materialId: "",
  siteFilter: "",
  departmentFilter: "",
  expirationFilter: "" as LotExpirationFilter | "",
  barcodeMatch: null as LotBarcodeMatch | null,
  exactLotId: null as string | null,
};

async function readList<T>(url: string, signal?: AbortSignal): Promise<T[]> {
  const response = await fetch(url, { cache: "no-store", signal });
  if (!response.ok) throw new Error("Inventory list unavailable");
  const { data } = await response.json();
  if (!Array.isArray(data)) throw new Error("Invalid inventory list");
  return data;
}

async function readLocations(signal: AbortSignal): Promise<ReceiptLocations> {
  const response = await fetch("/api/inventory/locations", { cache: "no-store", signal });
  if (!response.ok) throw new Error("Receipt locations unavailable");
  const { data } = await response.json();
  if (!Array.isArray(data?.sites) || !Array.isArray(data?.departments)) throw new Error("Invalid receipt location directory");
  return data;
}

export function InventoryLotWorkspace({ canManage, today,initialLotId,initialLotWork=false }: { canManage: boolean; today: string;initialLotId?:string;initialLotWork?:boolean }) {
  const [inventory, setInventory] = useState<{ materials: CatalogMaterial[]; lots: RegisterLot[]; locations: ReceiptLocations; balances: InventoryBalanceRecord[] } | null>(null);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [receivedReceipt, setReceivedReceipt] = useState<{ lotId: string; lotNumber: string }>();
  const [unconfirmedReceipt, setUnconfirmedReceipt] = useState<{ materialId: string; lotNumber: string }>();
  const [receiptMaterialId, setReceiptMaterialId] = useState("");
  const [receiptSiteId, setReceiptSiteId] = useState("");
  const [receiptDepartmentId, setReceiptDepartmentId] = useState("");
  const receiptForm = useRef<HTMLFormElement>(null);
  const [dispositionLotId, setDispositionLotId] = useState("");
  const dispositionHeading = useRef<HTMLHeadingElement>(null);
  const dispositionTrigger = useRef<HTMLButtonElement>(null);
  const [lotRecordPanel, setLotRecordPanel] = useState<LotRecordPanel | undefined>(()=>initialLotId&&initialLotWork?{lotId:initialLotId,kind:"accountability"}:undefined);
  const lotRecordButton = useRef<HTMLButtonElement>(null);
  const [dispositionStatus, setDispositionStatus] = useState<MaterialLotStatus | "">("");
  const [dispositionReason, setDispositionReason] = useState("");
  const [quantity, setQuantity] = useState("");
  const [receiptEvidenceRevision, setReceiptEvidenceRevision] = useState(0);
  const [receiptEvidencePending, setReceiptEvidencePending] = useState(false);
  const [view, setView] = useState<"lots" | "materials" | "stock">("lots");
  const [stockAction, setStockAction] = useState<InventoryBalanceRecord | null>(null);
  const [stockMode, setStockMode] = useState<"transaction" | "transfer">("transaction");
  const stockActionHeading = useRef<HTMLHeadingElement>(null);
  const [stockHistory, setStockHistory] = useState<{ balance: StockLocation; selection: number } | null>(null);
  const [stockLotId, setStockLotId] = useState<string | null>(null);
  const stockLotHeading = useRef<HTMLHeadingElement>(null);
  const lotRegisterTab = useRef<HTMLButtonElement>(null);
  const lotResults = useRef<HTMLParagraphElement>(null);
  const focusCatalogLotResults = useRef(false);
  const stockBalancesTab = useRef<HTMLButtonElement>(null);
  const [stockQuery, setStockQuery] = useState("");
  const [stockSite, setStockSite] = useState("");
  const [stockAvailability, setStockAvailability] = useState("");
  const [catalogQuery, setCatalogQuery] = useState("");
  const [lotFilters, setLotFilters] = useState(()=>({...defaultLotFilters,exactLotId:initialLotId??null}));
  const { query, status, materialId, siteFilter, departmentFilter, expirationFilter, barcodeMatch, exactLotId } = lotFilters;
  const [page, setPage] = useState(1);
  const materialsById = useMemo(() => new Map(inventory?.materials.map(material => [material.id, material])), [inventory]);
  const sitesById = useMemo(() => new Map(inventory?.locations.sites.map(site => [site.id, site])), [inventory]);
  const departmentsById = useMemo(() => new Map(inventory?.locations.departments.map(department => [department.id, department])), [inventory]);
  const lotsById = useMemo(() => new Map(inventory?.lots.map(lot => [lot.id, lot])), [inventory]);
  const receivedLot = receivedReceipt && lotsById.get(receivedReceipt.lotId);
  const receiptActionsDisabled = saving || loading || loadError || !receivedLot;
  const recordLot = lotRecordPanel ? lotsById.get(lotRecordPanel.lotId) : undefined;
  const recordMaterial = recordLot ? materialsById.get(recordLot.materialId) : undefined;
  const recordMaterialLabel = recordMaterial && `${recordMaterial.materialNumber} · ${recordMaterial.name}`;
  const stockLot = stockLotId ? lotsById.get(stockLotId) : undefined;
  const stockLotMaterial = stockLot ? materialsById.get(stockLot.materialId) : undefined;
  const currentStock = stockAction && inventory?.balances.find(balance =>
    balance.materialLotId === stockAction.materialLotId &&
    balance.siteId === stockAction.siteId && balance.departmentId === stockAction.departmentId);
  const stockActionAvailability = currentStock && stockAvailabilityLabel(
    lotsById.get(currentStock.materialLotId), currentStock.quantityOnHand, today,
  );
  const canRecordStock = stockActionAvailability === "Available" || stockActionAvailability === "Empty";

  function stockLocation(balance: StockTransferDestination) {
    const site = balance.siteId ? sitesById.get(balance.siteId)?.name ?? "Unknown site" : null;
    const department = balance.departmentId ? departmentsById.get(balance.departmentId)?.name ?? "Unknown department" : null;
    return [site, department].filter(Boolean).join(" · ") || "Unassigned";
  }

  function activeStockLocation(balance: StockTransferDestination) {
    const department = balance.departmentId ? departmentsById.get(balance.departmentId) : undefined;
    return (!balance.siteId || sitesById.get(balance.siteId)?.active === true) &&
      (!balance.departmentId || (department?.active === true && (!balance.siteId || department.siteId === balance.siteId)));
  }
  const stockRows = (inventory?.balances ?? []).map(balance => {
    const lot = lotsById.get(balance.materialLotId);
    const material = lot ? materialsById.get(lot.materialId) : undefined;
    const availability = stockAvailabilityLabel(lot, balance.quantityOnHand, today);
    return { balance, lot, material, availability };
  }).filter(({ balance, lot, material, availability }) => {
    if (stockLotId) return balance.materialLotId === stockLotId;
    const matchesSite = !stockSite || (stockSite === "unassigned" ? !balance.siteId : balance.siteId === stockSite);
    const matchesAvailability = !stockAvailability || availability === stockAvailability;
    const matchesQuery = [lot?.lotNumber, material?.name, material?.materialNumber]
      .some(value => (value ?? "").toLowerCase().includes(stockQuery.trim().toLowerCase()));
    return matchesSite && matchesAvailability && matchesQuery;
  });
  const activeMaterials = inventory?.materials.filter(material => material.status === "ACTIVE") ?? [];
  const catalogSearch = catalogQuery.trim().toLowerCase();
  const catalogMaterials = inventory?.materials.filter(material =>
    [material.materialNumber, material.name, material.manufacturer, material.catalogNumber]
      .some(value => value?.toLowerCase().includes(catalogSearch))) ?? [];
  const activeSites = inventory?.locations.sites.filter(site => site.active) ?? [];
  const activeDepartments = inventory ? availableReceiptDepartments(inventory.locations, receiptSiteId || null) : [];
  const siteUnavailable = Boolean(receiptSiteId && !sitesById.get(receiptSiteId)?.active);
  const departmentUnavailable = Boolean(receiptDepartmentId && !activeDepartments.some(department => department.id === receiptDepartmentId));
  const locationUnavailable = siteUnavailable || departmentUnavailable;
  const exactLotSearch = Boolean(barcodeMatch || exactLotId);
  const visibleLots = inventory && !(exactLotSearch && (loading || loadError)) ? filterLotRegister(inventory.lots, materialsById, {
    query, status, materialId, receiptSiteId: siteFilter === "unassigned" ? null : siteFilter,
    receiptDepartmentId: departmentFilter === "unassigned" ? null : departmentFilter || undefined,
    expiration: expirationFilter ? { kind: expirationFilter, today } : undefined,
    barcodeMatch,
    exactLotId,
  }) : [];
  const pageCount = Math.max(1, Math.ceil(visibleLots.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const pageLots = visibleLots.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([
      readList<CatalogMaterial>(materialsUrl, controller.signal),
      readList<RegisterLot>(lotsUrl, controller.signal),
      readLocations(controller.signal),
      readList<InventoryBalanceRecord>("/api/inventory/transactions", controller.signal),
    ]).then(([materials, lots, locations, balances]) => {
      if (!controller.signal.aborted) setInventory({ materials, lots, locations, balances });
    }).catch(() => {
      if (!controller.signal.aborted) setLoadError(true);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [revision]);

  useEffect(() => {
    if (view === "stock" && stockAction && stockMode === "transaction") stockActionHeading.current?.focus();
  }, [view, stockAction, stockMode]);

  useEffect(() => {
    if (view === "stock" && stockLotId) stockLotHeading.current?.focus();
  }, [view, stockLotId]);

  useLayoutEffect(() => {
    if (view === "lots" && (exactLotId || focusCatalogLotResults.current)) {
      focusCatalogLotResults.current = false;
      lotResults.current?.focus();
    }
  }, [view, exactLotId]);

  useLayoutEffect(() => {
    if (view === "lots" && dispositionLotId) dispositionHeading.current?.focus();
  }, [view, exactLotId, dispositionLotId]);

  const dispositionLot = lotsById.get(dispositionLotId);
  const dispositionMaterial = dispositionLot && materialsById.get(dispositionLot.materialId);
  const dispositionOptions = dispositionLot ? receiptDispositionOptions(dispositionLot.status, dispositionLot.expirationDate, today).filter(status=>status!=="ACCEPTED"||!dispositionLot.qualityClosurePending) : [];
  const needsAcceptanceEvidence = dispositionStatus === "ACCEPTED" && !dispositionLot?.hasAcceptanceCertificate;

  function openLotRecord(lotId: string, kind: LotRecordPanel["kind"], trigger: HTMLButtonElement) {
    lotRecordButton.current = trigger;
    if (lotRecordPanel?.lotId === lotId && lotRecordPanel.kind === kind) {
      document.getElementById(lotRecordHeadings[kind])?.focus();
      return;
    }
    setLotRecordPanel({ lotId, kind });
  }

  function closeLotRecord() {
    setLotRecordPanel(undefined);
    const trigger = lotRecordButton.current;
    const records = trigger?.closest("details");
    const target = trigger?.isConnected
      ? records && !records.open ? records.querySelector("summary") : trigger
      : lotRegisterTab.current;
    target?.focus();
  }

  function openDisposition(lotId: string, trigger: HTMLButtonElement) {
    dispositionTrigger.current = trigger;
    if (dispositionLotId === lotId) {
      dispositionHeading.current?.focus();
      return;
    }
    setDispositionLotId(lotId);
    setDispositionStatus("");
    setDispositionReason("");
  }

  function cancelDisposition() {
    setDispositionLotId("");
    setDispositionStatus("");
    setDispositionReason("");
    const trigger = dispositionTrigger.current;
    (trigger?.isConnected ? trigger : lotRegisterTab.current)?.focus();
  }

  async function saveDisposition(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canManage || saving || loading || loadError || !dispositionLot || !dispositionStatus || !dispositionOptions.includes(dispositionStatus) || !dispositionReason.trim()) return;
    const selectedFileId = new FormData(event.currentTarget).get("acceptanceEvidenceFileId");
    const acceptanceEvidenceFileId = needsAcceptanceEvidence && typeof selectedFileId === "string" ? selectedFileId : undefined;
    if (needsAcceptanceEvidence && !acceptanceEvidenceFileId) return;
    setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch(`${lotsUrl}/${encodeURIComponent(dispositionLot.id)}/status`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: dispositionStatus, reason: dispositionReason.trim(), acceptanceEvidenceFileId }),
      });
      if (!response.ok) { const body = await response.json().catch(() => null); setError(body?.error ?? "Could not record lot disposition."); return; }
      lotRecordButton.current = null;
      setLotRecordPanel({ lotId: dispositionLot.id, kind: "history" });
      setDispositionLotId(""); setDispositionStatus(""); setDispositionReason("");
      setNotice("Lot disposition recorded."); refresh();
    } catch { setError("The disposition could not be confirmed. Refresh the register before retrying."); setLoadError(true); }
    finally { setSaving(false); }
  }

  async function saveStockTransfer(destination: StockTransferDestination, quantity: number, reason: string) {
    if (!canManage || saving || loading || loadError || !currentStock || stockActionAvailability !== "Available" || !activeStockLocation(currentStock)) return;
    const source = currentStock;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/inventory/transfers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lotId: source.materialLotId, fromSiteId: source.siteId, fromDepartmentId: source.departmentId,
          toSiteId: destination.siteId, toDepartmentId: destination.departmentId, unitOfMeasure: source.unitOfMeasure,
          quantity, reason, occurredAt: new Date().toISOString(), transferKey: crypto.randomUUID(),
        }),
      });
      if (response.status >= 500) throw new Error("Transfer could not be confirmed");
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        setError(body?.error ?? "Stock transfer failed.");
        refresh();
        return;
      }
      setNotice(`Transferred ${quantity} ${source.unitOfMeasure} to ${stockLocation(destination)}.`);
    } catch {
      setError("The transfer could not be confirmed. Review the source history before trying again.");
    } finally {
      setSaving(false);
    }
    setStockAction(null);
    openStockHistory(source);
    refresh();
  }

  function openStockAction(balance: InventoryBalanceRecord, mode: "transaction" | "transfer") {
    setStockAction(balance);
    setStockMode(mode);
    setError("");
    setNotice("");
  }

  async function saveStockAction(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canManage || saving || loading || loadError || !canRecordStock || !currentStock) return;
    const current = currentStock;
    const data = new FormData(event.currentTarget);
    const transactionType = String(data.get("transactionType"));
    const quantity = Number(data.get("quantity"));
    const reason = String(data.get("reason") ?? "").trim();
    if (!["CONSUMPTION", "ADJUSTMENT_IN", "ADJUSTMENT_OUT"].includes(transactionType) || !Number.isFinite(quantity) || quantity <= 0 || !reason) return;
    if (transactionType !== "ADJUSTMENT_IN" && quantity > Number(current.quantityOnHand)) { setError("Quantity exceeds stock on hand."); return; }
    setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/inventory/transactions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lotId: current.materialLotId, siteId: current.siteId, departmentId: current.departmentId, unitOfMeasure: current.unitOfMeasure, transactionType, quantity, reason, occurredAt: new Date().toISOString() }) });
      if (!response.ok) { const body = await response.json().catch(() => null); setError(body?.error ?? "Stock transaction failed."); refresh(); return; }
      setStockAction(null);
      openStockHistory(current);
      setNotice("Stock transaction recorded.");
      refresh();
    } catch { setError("Transaction could not be confirmed. Refresh and verify before retrying."); setStockAction(null); setLoadError(true); }
    finally { setSaving(false); }
  }

  function openStockHistory(balance: StockLocation) {
    setStockHistory(previous => ({ balance, selection: (previous?.selection ?? 0) + 1 }));
  }

  function openStockBalances(lotId: string | null) {
    setStockLotId(lotId);
    setStockAction(null);
    setStockHistory(null);
    setView("stock");
  }

  function refresh() {
    setLoadError(false);
    setLoading(true);
    setRevision(current => current + 1);
  }

  function updateLotFilters(changes: Partial<typeof defaultLotFilters>) {
    setLotFilters(current => ({ ...current, barcodeMatch: null, exactLotId: null, ...changes }));
    setPage(1);
  }

  function clearLotFilters() {
    setLotFilters(defaultLotFilters);
    setPage(1);
  }

  function viewCatalogLots(catalogMaterialId: string) {
    focusCatalogLotResults.current = true;
    setView("lots");
    setLotFilters({ ...defaultLotFilters, materialId: catalogMaterialId });
    setPage(1);
    setDispositionLotId("");
    setLotRecordPanel(undefined);
  }

  function openReceivedLot(lotId: string, labelTrigger?: HTMLButtonElement) {
    setView("lots");
    setLotFilters({ ...defaultLotFilters, exactLotId: lotId });
    setPage(1);
    setDispositionLotId(current => current === lotId ? current : "");
    if (labelTrigger) {
      openLotRecord(lotId, "label", labelTrigger);
    } else {
      setLotRecordPanel(current => current?.lotId === lotId ? current : undefined);
      if (view === "lots" && exactLotId === lotId) lotResults.current?.focus();
    }
  }

  async function findLotByBarcode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || loading || loadError) return;
    const form = event.currentTarget;
    const barcodeValue = String(new FormData(form).get("barcode") ?? "").trim();
    if (!barcodeValue) return;

    if (exactLotSearch) clearLotFilters();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/inventory/controls?barcode=${encodeURIComponent(barcodeValue)}`, { cache: "no-store" });
      if (response.status === 409) {
        setError("No inventory lot matches that barcode.");
        return;
      }
      if (!response.ok) throw new Error("Barcode lookup failed");
      const { data } = await response.json();
      if (typeof data?.id !== "string" || data.barcodeValue !== barcodeValue) throw new Error("Invalid barcode match");
      const lotId = data.id;
      setLotFilters({ ...defaultLotFilters, barcodeMatch: { lotId, barcodeValue } });
      setPage(1);
      setDispositionLotId(current => current === lotId ? current : "");
      setLotRecordPanel(current => current?.lotId === lotId ? current : undefined);
      form.reset();
      refresh();
    } catch {
      setError("The barcode lookup failed. Try again.");
    } finally {
      setSaving(false);
    }
  }

  async function checkUnconfirmedReceipt() {
    if (!canManage || saving || loading || !unconfirmedReceipt) return;
    const { materialId, lotNumber } = unconfirmedReceipt;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const lots = await readList<RegisterLot>(`${lotsUrl}?materialId=${encodeURIComponent(materialId)}`);
      const match = lots.find(lot => lot.materialId === materialId && lot.lotNumber === lotNumber);
      setUnconfirmedReceipt(undefined);
      if (match) {
        openReceivedLot(match.id);
        refresh();
        setNotice("A matching lot exists. Review its details before submitting another receipt.");
      } else {
        setNotice("No matching lot was found. Check the receipt details before retrying.");
      }
    } catch {
      setError("Could not check the receipt. Try checking again.");
    } finally {
      setSaving(false);
    }
  }

  function receiveCatalogMaterial(material: CatalogMaterial) {
    const form = receiptForm.current;
    const disclosure = form?.closest("details");
    if (!canManage || saving || loading || loadError || unconfirmedReceipt || material.status !== "ACTIVE" || !form || !disclosure) return;

    disclosure.open = true;
    const draft = new FormData(form);
    const hasReceiptDetails = receiptEvidencePending || receiptSiteId || receiptDepartmentId || draft.get("receivedAt") !== today ||
      ["lotNumber", "receiptBarcode", "expirationDate", "quantityReceived", "unitOfMeasure", "evidenceFileId"]
        .some(field => Boolean(draft.get(field)));
    if (receiptMaterialId !== material.id && hasReceiptDetails) {
      setNotice("Receipt details are already entered. Review them before changing the material.");
      form.querySelector<HTMLSelectElement>('[name="materialId"]')?.focus();
      return;
    }
    setReceiptMaterialId(material.id);
    setReceivedReceipt(undefined);
    setNotice("");
    setError("");
    form.querySelector<HTMLInputElement>('[name="lotNumber"]')?.focus();
  }

  async function submit(event: FormEvent<HTMLFormElement>, kind: "material" | "receipt") {
    event.preventDefault();
    if (!canManage || saving || loading || loadError) return;
    if (kind === "receipt" && (locationUnavailable || unconfirmedReceipt || receiptEvidencePending)) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const field = (name: string) => String(data.get(name) ?? "").trim();
    const material = kind === "material";
    const payload = material
      ? { materialNumber: field("materialNumber"), name: field("name"),
          manufacturer: field("manufacturer") || null, catalogNumber: field("catalogNumber") || null }
      : { materialId: field("materialId"), lotNumber: field("lotNumber"), receivedAt: field("receivedAt"),
          expirationDate: field("expirationDate") || null, quantityReceived: quantity === "" ? null : Number(quantity),
          unitOfMeasure: field("unitOfMeasure") || null, siteId: receiptSiteId || null, departmentId: receiptDepartmentId || null,
          evidenceFileId: field("evidenceFileId") || null, barcodeValue: field("receiptBarcode") || null };
    setSaving(true);
    setError("");
    setNotice("");
    setReceivedReceipt(undefined);
    try {
      const response = await fetch(material ? materialsUrl : lotsUrl, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
      });
      if (!material && response.status >= 500) throw new Error("The receipt could not be confirmed");
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        setError(body?.error ?? (material ? "Could not register the material." : "Could not record the receipt."));
        return;
      }
      const body = await response.json().catch(() => null);
      form.reset();
      if (material) {
        if (typeof body?.data?.id === "string" && !receiptMaterialId) setReceiptMaterialId(body.data.id);
        setNotice("Material registered.");
      } else {
        setQuantity("");
        setReceiptEvidenceRevision(current => current + 1);
        setReceiptSiteId("");
        setReceiptDepartmentId("");
        setView("lots");
        clearLotFilters();
        if (typeof body?.data?.id === "string" && typeof body.data.lotNumber === "string") {
          setReceivedReceipt({ lotId: body.data.id, lotNumber: body.data.lotNumber });
        } else {
          setNotice("Lot receipt recorded with status Received.");
        }
      }
      refresh();
    } catch {
      if (material) {
        setError("The save could not be confirmed. Refresh the register and check for the record before retrying.");
      } else {
        setUnconfirmedReceipt({ materialId: field("materialId"), lotNumber: field("lotNumber") });
      }
    } finally {
      setSaving(false);
    }
  }

  return <section className="workspace-section" aria-labelledby="inventory-heading">
    <div className="workspace-heading"><h2 id="inventory-heading">Inventory</h2></div>
    <div className="form-stack">
      <div>
        <button type="button" className="secondary-button" disabled={loading || saving} onClick={refresh}>Refresh inventory</button>
      </div>
      {loading && <p role="status">Loading inventory…</p>}
      {loadError && <p role="alert">Unable to load current inventory. Refresh inventory to try again.</p>}
      {canManage && inventory && <div className="form-stack">
        <details className="card">
          <summary>Register material</summary>
          <form onSubmit={event => void submit(event, "material")}>
            <fieldset className="admin-form" disabled={saving || loading || loadError} aria-label="Register material">
              <label>Material number<input name="materialNumber" required maxLength={80} /></label>
              <label>Material name<input name="name" required maxLength={240} /></label>
              <label>Manufacturer<input name="manufacturer" maxLength={240} /></label>
              <label>Catalog number<input name="catalogNumber" maxLength={240} /></label>
              <button type="submit">Register material</button>
            </fieldset>
          </form>
        </details>
        <details className="card">
          <summary>Receive lot</summary>
          {activeMaterials.length === 0 && <p>Register an active material before receiving a lot.</p>}
          <form ref={receiptForm} onSubmit={event => void submit(event, "receipt")}>
            <fieldset className="admin-form" disabled={saving || loading || loadError || activeMaterials.length === 0}
              aria-label="Receive lot">
              <label>Material
                <select name="materialId" required value={receiptMaterialId} onChange={event => setReceiptMaterialId(event.target.value)}>
                  <option value="">Select an active material</option>
                  {activeMaterials.map(material => <option key={material.id} value={material.id}>
                    {material.materialNumber} · {material.name}
                  </option>)}
                </select>
              </label>
              <label>Lot number<input name="lotNumber" required maxLength={120} /></label>
              <label>Barcode (optional)<input name="receiptBarcode" maxLength={240} autoComplete="off"
                onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }} /></label>
              <label>Received date<input name="receivedAt" type="date" defaultValue={today} required /></label>
              <label>Expiration date<input name="expirationDate" type="date" /></label>
              <label>Receipt site
                <select value={receiptSiteId} onChange={event => {
                  setReceiptSiteId(event.target.value);
                  setReceiptDepartmentId("");
                }}>
                  <option value="">No site assigned</option>
                  {siteUnavailable && <option value={receiptSiteId} disabled>Previously selected site is unavailable</option>}
                  {activeSites.map(site => <option key={site.id} value={site.id}>{site.name}</option>)}
                </select>
              </label>
              <label>Receipt department
                <select value={receiptDepartmentId} onChange={event => setReceiptDepartmentId(event.target.value)}>
                  <option value="">No department assigned</option>
                  {departmentUnavailable && <option value={receiptDepartmentId} disabled>Previously selected department is unavailable</option>}
                  {activeDepartments.map(department => <option key={department.id} value={department.id}>{department.name}</option>)}
                </select>
              </label>
              <label>Quantity received<input name="quantityReceived" type="number" min={0} step="0.0001" value={quantity}
                onChange={event => setQuantity(event.target.value)} /></label>
              <label>Unit of measure<input name="unitOfMeasure" maxLength={80} required={quantity !== ""} /></label>
              <GovernedEvidenceFilePicker key={receiptEvidenceRevision} name="evidenceFileId" domain="inventory" disabled={saving || loading || loadError}
                onAttachmentPendingChange={setReceiptEvidencePending} />
              {locationUnavailable && <p role="alert">The selected receipt location is unavailable. Select a current site and department or clear the selection.</p>}
              <button type="submit" disabled={locationUnavailable || Boolean(unconfirmedReceipt) || receiptEvidencePending}>Record receipt</button>
            </fieldset>
          </form>
        </details>
        {unconfirmedReceipt && <div className="form-stack">
          <p role="status">The receipt for lot {unconfirmedReceipt.lotNumber} could not be confirmed.</p>
          <div><button type="button" className="secondary-button" disabled={saving || loading}
            onClick={() => void checkUnconfirmedReceipt()}>Check receipt</button></div>
        </div>}
        {receivedReceipt && <div className="form-stack">
          <p role="status">Lot {receivedReceipt.lotNumber} recorded as Received.</p>
          <div className="section-nav">
            <button type="button" className="secondary-button" disabled={receiptActionsDisabled}
              onClick={() => openReceivedLot(receivedReceipt.lotId)}>View received lot</button>
            <button type="button" className="secondary-button" disabled={receiptActionsDisabled}
              onClick={event => openReceivedLot(receivedReceipt.lotId, event.currentTarget)}>Open lot label</button>
            {receivedLot && receiptDispositionOptions(receivedLot.status, receivedLot.expirationDate, today).length > 0 &&
              <button type="button" className="secondary-button" disabled={receiptActionsDisabled}
                onClick={event => {
                  openReceivedLot(receivedReceipt.lotId);
                  setLotRecordPanel(undefined);
                  openDisposition(receivedReceipt.lotId, event.currentTarget);
                }}>Review received lot</button>}
          </div>
        </div>}
        {notice && <p role="status">{notice}</p>}
        {error && <p role="alert">{error}</p>}
      </div>}
      {inventory && <div className="module-section-stack">
        <nav className="section-nav" aria-label="Inventory records">
          <button ref={lotRegisterTab} type="button" aria-current={view === "lots" ? "page" : undefined} onClick={() => setView("lots")}>Lot register</button>
          <button type="button" aria-current={view === "materials" ? "page" : undefined} onClick={() => setView("materials")}>Material catalog</button>
          <button ref={stockBalancesTab} type="button" aria-current={view === "stock" ? "page" : undefined}
            onClick={() => { if (stockLotId) openStockBalances(null); else setView("stock"); }}>Stock balances</button>
        </nav>
        {view === "stock" ? <>
          {stockLotId ? <div className="card form-stack">
            <h3 ref={stockLotHeading} tabIndex={-1}>Stock for lot {stockLot?.lotNumber ?? "unavailable"}</h3>
            {stockLotMaterial && <p>{stockLotMaterial.materialNumber} · {stockLotMaterial.name}</p>}
            <div className="section-nav">
              <button type="button" onClick={() => { setView("lots"); lotRegisterTab.current?.focus(); }}>Back to lot register</button>
              <button type="button" onClick={() => { openStockBalances(null); stockBalancesTab.current?.focus(); }}>Open stock search</button>
            </div>
          </div> : <div className="admin-form">
            <label>Search stock<input type="search" value={stockQuery} onChange={event => setStockQuery(event.target.value)} placeholder="Material or lot number" /></label>
            <label>Stock site<select value={stockSite} onChange={event => setStockSite(event.target.value)}><option value="">All sites</option><option value="unassigned">Unassigned</option>{inventory.locations.sites.map(site => <option key={site.id} value={site.id}>{site.name}</option>)}</select></label>
            <label>Availability<select value={stockAvailability} onChange={event => setStockAvailability(event.target.value)}><option value="">All stock</option>{["Available", "Restricted", "Expired", "Empty", "Unknown"].map(value => <option key={value}>{value}</option>)}</select></label>
          </div>}
          {canManage && stockAction && stockMode === "transaction" && <form className="card form-stack" onSubmit={event => void saveStockAction(event)}
            key={JSON.stringify([stockAction.materialLotId, stockAction.siteId, stockAction.departmentId, currentStock?.unitOfMeasure])}>
            <h3 ref={stockActionHeading} tabIndex={-1}>Record stock transaction</h3>
            <p>Lot {lotsById.get(stockAction.materialLotId)?.lotNumber ?? "unavailable"} · {stockLocation(stockAction)}</p>
            {currentStock && <p>{String(currentStock.quantityOnHand)} {currentStock.unitOfMeasure} on hand</p>}
            {!loading && !loadError && !canRecordStock && <p role="status">This stock balance is no longer available for transactions.</p>}
            <fieldset className="admin-form" disabled={saving || loading || loadError || !canRecordStock}>
              <label>Transaction<select key={stockActionAvailability || ""} name="transactionType" defaultValue={stockActionAvailability === "Empty" ? "ADJUSTMENT_IN" : "CONSUMPTION"} required>
                {stockActionAvailability !== "Empty" && <option value="CONSUMPTION">Consumption</option>}
                <option value="ADJUSTMENT_IN">Increase stock</option>
                {stockActionAvailability !== "Empty" && <option value="ADJUSTMENT_OUT">Decrease stock / waste</option>}
              </select></label>
              <label>Quantity ({currentStock?.unitOfMeasure ?? stockAction.unitOfMeasure})<input name="quantity" type="number" min="0.0001" step="0.0001" required /></label>
              <label>Reason<textarea name="reason" required maxLength={2000} /></label>
              <button type="submit">Record transaction</button>
            </fieldset>
            <div><button type="button" className="secondary-button" disabled={saving} onClick={() => setStockAction(null)}>Cancel</button></div>
          </form>}
          {canManage && stockAction && stockMode === "transfer" && <InventoryStockTransfer
            key={JSON.stringify([stockAction.materialLotId, stockAction.siteId, stockAction.departmentId, currentStock?.unitOfMeasure])}
            source={currentStock ?? stockAction}
            lotNumber={lotsById.get(stockAction.materialLotId)?.lotNumber ?? "unavailable"}
            sourceLocation={stockLocation(stockAction)}
            locations={inventory.locations}
            available={stockActionAvailability === "Available" && Boolean(currentStock && activeStockLocation(currentStock))}
            disabled={saving || loading || loadError}
            saving={saving}
            onTransfer={saveStockTransfer}
            onCancel={() => setStockAction(null)}
          />}
          {stockHistory && <InventoryStockHistory
            key={stockHistory.selection}
            balance={stockHistory.balance}
            lotNumber={lotsById.get(stockHistory.balance.materialLotId)?.lotNumber ?? "unavailable"}
            location={stockLocation(stockHistory.balance)}
            revision={revision}
            locationName={stockLocation}
            onOpenLocation={openStockHistory}
            onClose={() => setStockHistory(null)}
          />}
          <p role="status">{stockRows.length} matching stock balances{loading || loadError ? " (last loaded; refresh required)" : ""}</p>
          <div className="table-wrap"><table aria-label="Stock balances"><thead><tr>
            {["Material", "Lot", "Location", "On hand", "Availability", "Actions"].map(label => <th key={label} scope="col">{label}</th>)}
          </tr></thead><tbody>
            {stockRows.map(({ balance, lot, material, availability }) => {
              const location = stockLocation(balance);
              return <tr key={JSON.stringify([balance.materialLotId, balance.siteId, balance.departmentId])}>
                <td>{material ? `${material.materialNumber} · ${material.name}` : "Unknown material"}</td>
                <th scope="row">{lot?.lotNumber ?? "Unknown lot"}</th>
                <td>{location}</td><td>{String(balance.quantityOnHand)} {balance.unitOfMeasure}</td><td>{availability}</td>
                <td>
                  <button type="button" className="secondary-button"
                    aria-label={`View history for lot ${lot?.lotNumber ?? "unavailable"} at ${location}`}
                    onClick={() => openStockHistory(balance)}>View history</button>
                  {canManage && (availability === "Available" || availability === "Empty") &&
                    <button type="button" disabled={saving || loading || loadError}
                      onClick={() => openStockAction(balance, "transaction")}>Record usage / adjustment</button>}
                  {canManage && availability === "Available" && activeStockLocation(balance) &&
                    <button type="button" disabled={saving || loading || loadError}
                      aria-label={`Transfer stock for lot ${lot?.lotNumber ?? "unavailable"} from ${location}`}
                      onClick={() => openStockAction(balance, "transfer")}>Transfer stock</button>}
                </td>
              </tr>;
            })}
            {stockRows.length === 0 && <tr><td colSpan={6}>{stockLotId ? "No stock balances recorded for this lot." : "No matching stock balances."}</td></tr>}
          </tbody></table></div>
        </> : view === "lots" ? <>
          <form className="admin-form" aria-label="Find lot by barcode" onSubmit={event => void findLotByBarcode(event)}>
            <label>Scan or enter barcode<input name="barcode" required maxLength={240} autoComplete="off"
              readOnly={saving || loading || loadError} /></label>
            <button type="submit" className="secondary-button" disabled={saving || loading || loadError}>Find lot by barcode</button>
          </form>
          <div className="admin-form">
            <label>Search lots<input type="search" placeholder="Lot number, material number, or name" value={query}
              onChange={event => updateLotFilters({ query: event.target.value })} /></label>
            <label>Material<select value={materialId} onChange={event => updateLotFilters({ materialId: event.target.value })}>
              <option value="">All materials</option>
              {inventory.materials.map(material => <option key={material.id} value={material.id}>{material.materialNumber} · {material.name}</option>)}
            </select></label>
            <label>Status<select value={status} onChange={event => updateLotFilters({ status: event.target.value as MaterialLotStatus | "" })}>
              <option value="">All statuses</option>
              {Object.entries(lotStatusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select></label>
            <label>Receipt site<select value={siteFilter} onChange={event => updateLotFilters({ siteFilter: event.target.value })}>
              <option value="">All sites</option>
              <option value="unassigned">No site assigned</option>
              {inventory.locations.sites.map(site => <option key={site.id} value={site.id}>
                {site.active ? site.name : `${site.name} (inactive)`}
              </option>)}
            </select></label>
            <label>Receipt department<select value={departmentFilter} onChange={event => updateLotFilters({ departmentFilter: event.target.value })}>
              <option value="">All departments</option>
              <option value="unassigned">No department assigned</option>
              {inventory.locations.departments.map(department => {
                const site = department.siteId ? sitesById.get(department.siteId)?.name ?? "Unknown site" : "No site";
                return <option key={department.id} value={department.id}>
                  {department.name} · {site}{department.active ? "" : " (inactive)"}
                </option>;
              })}
            </select></label>
            <label>Expiration date<select value={expirationFilter} onChange={event => updateLotFilters({ expirationFilter: event.target.value as LotExpirationFilter | "" })}>
              <option value="">Any expiration date</option>
              <option value="past">Past expiration date</option>
              <option value="next-30-days">Expires within 30 days</option>
              <option value="missing">No expiration date</option>
            </select></label>
            <button type="button" className="secondary-button" disabled={!Object.values(lotFilters).some(Boolean)}
              onClick={clearLotFilters}>Clear lot filters</button>
          </div>
          {canManage && dispositionLot && <form className="card form-stack" aria-labelledby="inventory-disposition-heading"
            onSubmit={event => void saveDisposition(event)}>
            <h3 id="inventory-disposition-heading" ref={dispositionHeading} tabIndex={-1}>Disposition: {dispositionLot.lotNumber}</h3>
            {dispositionMaterial && <p>{dispositionMaterial.materialNumber} · {dispositionMaterial.name}</p>}
            <fieldset className="admin-form" disabled={saving || loading || loadError}>
              <label>New status<select required value={dispositionStatus} onChange={event => setDispositionStatus(event.target.value as MaterialLotStatus | "")}>
                <option value="">Select disposition</option>
                {dispositionOptions.map(option => <option key={option} value={option}>{lotStatusLabels[option]}</option>)}
              </select></label>
              {dispositionLot.qualityClosurePending&&<p>Acceptance is blocked until the linked quality follow-up has signed closure. Quarantine and other protective dispositions remain available. Refresh inventory after closure.</p>}
              <label>{needsAcceptanceEvidence ? "Acceptance reason and certificate summary" : "Reason"}<textarea required maxLength={2000} value={dispositionReason} onChange={event => setDispositionReason(event.target.value)} /></label>
              {needsAcceptanceEvidence && <GovernedEvidenceFilePicker key={dispositionLot.id}
                name="acceptanceEvidenceFileId" domain="inventory" required disabled={saving || loading || loadError} />}
              {dispositionStatus === "ACCEPTED" && dispositionLot.hasAcceptanceCertificate && <p>Acceptance certificate already recorded.</p>}
              {dispositionStatus === "ACCEPTED" && <p>Acceptance posts the received quantity at its recorded location if not already posted.</p>}
              <button type="submit" disabled={!dispositionStatus || !dispositionOptions.includes(dispositionStatus) || !dispositionReason.trim()}>
                {dispositionStatus === "ACCEPTED" ? "Accept lot" : "Record disposition"}
              </button>
              <button type="button" className="secondary-button" onClick={cancelDisposition}>Cancel</button>
            </fieldset>
          </form>}
          {recordLot && lotRecordPanel?.kind === "accountability" && <InventoryLotAccountability key={recordLot.id}
            lotId={recordLot.id} lotNumber={recordLot.lotNumber} material={recordMaterialLabel} canManage={canManage}
            disabled={saving||loading||loadError} refreshVersion={revision} close={closeLotRecord}
            onReview={receiptDispositionOptions(recordLot.status,recordLot.expirationDate,today).length>0?event=>{setLotRecordPanel(undefined);openDisposition(recordLot.id,event.currentTarget);}:undefined}
            onHistory={event=>openLotRecord(recordLot.id,"history",event.currentTarget)} onStock={()=>openStockBalances(recordLot.id)}/>}
          {recordLot && lotRecordPanel?.kind === "certificate" && <InventoryAcceptanceCertificate key={recordLot.id}
            lotId={recordLot.id} lotNumber={recordLot.lotNumber} material={recordMaterialLabel} close={closeLotRecord} />}
          {recordLot && lotRecordPanel?.kind === "history" && <InventoryLotDispositionHistory key={`${recordLot.id}:${revision}`}
            lotId={recordLot.id} lotNumber={recordLot.lotNumber} material={recordMaterialLabel} close={closeLotRecord} onQualityChanged={refresh} />}
          {canManage && recordLot && lotRecordPanel?.kind === "label" && <InventoryLotLabel key={`${recordLot.id}:${revision}`}
            lotId={recordLot.id} lotNumber={recordLot.lotNumber} material={recordMaterialLabel} barcode={recordLot.barcodeValue}
            disabled={saving || loading || loadError} close={closeLotRecord} onBarcodeAssigned={barcodeValue => {
              setInventory(current => current && ({ ...current, lots: current.lots.map(lot =>
                lot.id === recordLot.id ? { ...lot, barcodeValue } : lot) }));
            }} />}
          <p role="status" ref={lotResults} tabIndex={-1}>
            {exactLotId && pageLots.length === 1 ? `Showing received lot ${pageLots[0].lotNumber}.`
              : `Showing ${pageLots.length} of ${visibleLots.length} matching lots`}
          </p>
          {barcodeMatch && pageLots.length === 1 && <p>Filtered by barcode <strong>{barcodeMatch.barcodeValue}</strong></p>}
          <div className="table-wrap"><table aria-label="Lot register">
            <thead><tr>{["Lot number", "Material", "Status", "Received", "Receipt location", "Expires", "Quantity received", "Receipt evidence", "Actions"].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
            <tbody>
              {pageLots.map(lot => {
                const material = materialsById.get(lot.materialId);
                const site = lot.siteId ? sitesById.get(lot.siteId)?.name ?? "Unknown site" : null;
                const department = lot.departmentId ? departmentsById.get(lot.departmentId)?.name ?? "Unknown department" : null;
                return <tr key={lot.id}>
                  <th scope="row">{lot.lotNumber}</th>
                  <td>{material ? `${material.materialNumber} · ${material.name}` : "Material unavailable"}</td>
                  <td>{lotStatusLabels[lot.status]}{lot.qualityClosurePending&&<p>Linked quality closure pending</p>}</td>
                  <td>{lot.receivedAt.slice(0, 10)}</td>
                  <td>{[site, department].filter(Boolean).join(" · ") || "Unassigned"}</td>
                  <td>{lot.expirationDate?.slice(0, 10) ?? "—"}</td>
                  <td>{lot.quantityReceived === null ? "—" : [lot.quantityReceived, lot.unitOfMeasure].filter(value => value !== null).join(" ")}</td>
                  <td>{lot.evidenceFileId ? <EvidenceDownloadButton
                    endpoint={`${lotsUrl}/${encodeURIComponent(lot.id)}/receipt-evidence`}
                    label="Download evidence"
                    accessibleLabel={`Download evidence for lot ${lot.lotNumber}${material ? ` · ${material.materialNumber}` : ""}`}
                    fallbackName="receipt-evidence"
                    errorMessage="Receipt evidence could not be downloaded."
                  /> : "None"}</td>
                  <td>
                    <button type="button" className="secondary-button" disabled={saving}
                      aria-label={`View stock for lot ${lot.lotNumber}${material ? ` · ${material.materialNumber}` : ""}`}
                      onClick={() => openStockBalances(lot.id)}>View stock</button>
                    {canManage && receiptDispositionOptions(lot.status, lot.expirationDate, today).length > 0 &&
                      <button type="button" disabled={saving || loading || loadError}
                        onClick={event => openDisposition(lot.id, event.currentTarget)}>Review lot</button>}
                    <button type="button" className="secondary-button" disabled={saving||loading||loadError}
                      onClick={event=>openLotRecord(lot.id,"accountability",event.currentTarget)}>Lot review &amp; owner</button>
                    <details className="workspace-disclosure lot-record-actions">
                      <summary aria-label={`Lot records for ${lot.lotNumber}${material ? ` · ${material.materialNumber}` : ""}`}>Lot records</summary>
                      <div className="workspace-disclosure-content">
                        {lot.hasAcceptanceCertificate && <button type="button" className="secondary-button"
                          aria-label={`View acceptance certificate for lot ${lot.lotNumber}${material ? ` · ${material.materialNumber}` : ""}`}
                          onClick={event => openLotRecord(lot.id, "certificate", event.currentTarget)}>View certificate</button>}
                        <button type="button" className="secondary-button"
                          aria-label={`View disposition history for lot ${lot.lotNumber}${material ? ` · ${material.materialNumber}` : ""}`}
                          onClick={event => openLotRecord(lot.id, "history", event.currentTarget)}>Disposition history</button>
                        {canManage && <button type="button" className="secondary-button" disabled={saving || loading || loadError}
                          aria-label={`Manage label for lot ${lot.lotNumber}${material ? ` · ${material.materialNumber}` : ""}`}
                          onClick={event => openLotRecord(lot.id, "label", event.currentTarget)}>Lot label</button>}
                      </div>
                    </details>
                  </td>
                </tr>;
              })}
              {pageLots.length === 0 && <tr><td colSpan={9}>{exactLotSearch && loading ? "Refreshing the matched lot…"
                : inventory.lots.length === 0 ? "No lots have been received." : "No lots match these filters."}</td></tr>}
            </tbody>
          </table></div>
          {pageCount > 1 && <div className="section-nav" aria-label="Lot register pages">
            <button type="button" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>Previous</button>
            <span>Page {currentPage} of {pageCount}</span>
            <button type="button" disabled={currentPage === pageCount} onClick={() => setPage(currentPage + 1)}>Next</button>
          </div>}
        </> : <>
          <div className="admin-form">
            <label>Search materials<input type="search" value={catalogQuery}
              onChange={event => setCatalogQuery(event.target.value)} placeholder="Number, name, manufacturer, or catalog number" /></label>
          </div>
          {catalogSearch && inventory.materials.length > 0 && <p role="status">
            Showing {catalogMaterials.length} of {inventory.materials.length} materials.
          </p>}
          <div className="table-wrap"><table aria-label="Material catalog">
            <thead><tr>{["Material number", "Name", "Manufacturer", "Catalog number", "Status"].map(label => <th key={label} scope="col">{label}</th>)}
              <th scope="col">Actions</th></tr></thead>
            <tbody>
              {catalogMaterials.map(material => <tr key={material.id}>
                <th scope="row">{material.materialNumber}</th><td>{material.name}</td><td>{material.manufacturer ?? "—"}</td>
                <td>{material.catalogNumber ?? "—"}</td><td>{material.status === "ACTIVE" ? "Active" : "Inactive"}</td>
                <td><div className="section-nav">
                  <button type="button" className="secondary-button"
                    aria-label={`View lots for ${material.materialNumber} · ${material.name}`}
                    disabled={saving || loading || loadError}
                    onClick={() => viewCatalogLots(material.id)}>View lots</button>
                  {canManage && material.status === "ACTIVE" && <button type="button" className="secondary-button"
                    aria-label={`Receive lot for ${material.materialNumber} · ${material.name}`}
                    disabled={saving || loading || loadError || Boolean(unconfirmedReceipt)}
                    onClick={() => receiveCatalogMaterial(material)}>Receive lot</button>}
                </div></td>
              </tr>)}
              {catalogMaterials.length === 0 && <tr><td colSpan={6}>
                {inventory.materials.length === 0 ? "No materials have been registered." : "No materials match this search."}
              </td></tr>}
            </tbody>
          </table></div>
        </>}
      </div>}
    </div>
  </section>;
}
