import apiClient from '@/lib/axios';

export interface YoxInvoiceLineItem {
  srNo: number;
  productId: string;
  variantId: string;
  productName: string;
  sku: string;
  hsnCode: string;
  size?: string | null;
  color?: string | null;
  quantity: number;
  unitPricePaise: number;
  discountPaise: number;
  taxableValuePaise: number;
  gstRatePercent: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  lineTotalPaise: number;
}

export interface YoxInvoiceDTO {
  _id: string;
  invoiceNumber: string;
  documentType: 'TAX_INVOICE' | 'CREDIT_NOTE';
  status: 'ISSUED' | 'CANCELLED' | 'CREDIT_NOTE_ISSUED';
  orderId: string;
  orderNumber: string;
  userId: string;
  financialYear: string;
  issuedAt: string;
  creditNoteNumber?: string | null;
  parentInvoiceNumber?: string | null;
  sellerSnapshot: {
    legalName: string;
    storeName: string;
    address: string;
    gstin: string;
    pan: string;
    state: string;
    stateCode: string;
    supportEmail: string;
    supportPhone: string;
    authorizedSignatory: string;
  };
  buyerSnapshot: {
    fullName: string;
    email?: string | null;
    phone: string;
    billingAddress: string;
    customerGstin?: string | null;
  };
  shippingSnapshot: {
    fullName: string;
    phone: string;
    streetAddress: string;
    addressLine2?: string | null;
    landmark?: string | null;
    city: string;
    state: string;
    stateCode: string;
    postalCode: string;
    country: string;
  };
  placeOfSupply: {
    state: string;
    stateCode: string;
    supplyType: 'INTRA_STATE' | 'INTER_STATE';
    basis: string;
  };
  paymentSnapshot: {
    paymentMethod: string;
    paymentStatus: string;
    transactionId?: string | null;
  };
  isTaxInclusive: boolean;
  lineItems: YoxInvoiceLineItem[];
  summary: {
    subtotalPaise: number;
    discountPaise: number;
    shippingTaxablePaise: number;
    shippingTotalPaise: number;
    totalTaxablePaise: number;
    totalCgstPaise: number;
    totalSgstPaise: number;
    totalIgstPaise: number;
    totalTaxPaise: number;
    roundingAdjustmentPaise: number;
    grandTotalPaise: number;
    amountInWords: string;
  };
  terms: string;
}

export const invoicesApi = {
  getByOrder: async (
    orderId: string,
    type: 'TAX_INVOICE' | 'CREDIT_NOTE' = 'TAX_INVOICE'
  ): Promise<YoxInvoiceDTO> => {
    const res = await apiClient.get<{ success: boolean; data: YoxInvoiceDTO }>(
      `/invoices/order/${encodeURIComponent(orderId)}`,
      { params: { type } }
    );
    return res.data.data;
  },

  downloadPdf: async (
    orderId: string,
    filenameHint?: string,
    type: 'TAX_INVOICE' | 'CREDIT_NOTE' = 'TAX_INVOICE'
  ): Promise<void> => {
    const res = await apiClient.get(`/invoices/order/${encodeURIComponent(orderId)}/pdf`, {
      params: { type },
      responseType: 'blob',
    });

    const blob = new Blob([res.data], { type: 'application/pdf' });
    if (blob.size < 100) {
      throw new Error('Downloaded invoice PDF was empty.');
    }

    const disposition = String(res.headers?.['content-disposition'] || '');
    const match = disposition.match(/filename="?([^"]+)"?/i);
    const filename = match?.[1] || filenameHint || `YOX-Invoice-${orderId}.pdf`;

    const url = window.URL.createObjectURL(blob);
    try {
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } finally {
      window.URL.revokeObjectURL(url);
    }
  },
};
