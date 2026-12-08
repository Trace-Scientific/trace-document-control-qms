-- A payment request must reference an invoice belonging to the same customer.
ALTER TABLE "CommercialInvoice" ADD CONSTRAINT "CommercialInvoice_id_customerAccountId_key" UNIQUE ("id","customerAccountId");
ALTER TABLE "ClientPaymentRequest" ADD CONSTRAINT "ClientPaymentRequest_invoice_customer_fkey" FOREIGN KEY ("invoiceId","customerAccountId") REFERENCES "CommercialInvoice"("id","customerAccountId") ON DELETE RESTRICT;
