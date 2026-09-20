/** Compare the bank description transcribed by the administrator, never infer an invoice. */
export function matchesInvoiceDescription(description, invoiceNumber) {
  return typeof description === "string" && typeof invoiceNumber === "string"
    && invoiceNumber.length > 0 && description.trim() === invoiceNumber;
}
