import apiClient from '@/lib/axios';

export interface AnnouncementItem {
  text: string;
  link: string;
}

export type ShippingMode = 'FREE_ALL' | 'FREE_ABOVE_THRESHOLD' | 'FLAT_FEE';

export type WarehouseVerificationStatus =
  | 'NOT_VERIFIED'
  | 'VERIFICATION_IN_PROGRESS'
  | 'VERIFIED'
  | 'VERIFICATION_FAILED'
  | 'CREDENTIALS_NOT_CONFIGURED'
  | 'VERIFICATION_UNAVAILABLE';

export interface Warehouse {
  id: string;
  displayName: string;
  pickupNickname: string;
  companyName: string;
  contactPerson: string;
  contactPhone: string;
  addressLine1: string;
  addressLine2: string;
  city: string;
  district: string;
  state: string;
  postalCode: string;
  country: string;
  isPrimary: boolean;
  isActive: boolean;
  verificationStatus: WarehouseVerificationStatus;
  lastVerifiedAt: string | null;
  verificationMessage: string | null;
  verifiedShiprocketLocationId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WarehouseInput {
  displayName: string;
  pickupNickname: string;
  companyName: string;
  contactPerson: string;
  contactPhone: string;
  addressLine1: string;
  addressLine2?: string;
  city: string;
  district: string;
  state: string;
  postalCode: string;
  country: string;
  isPrimary?: boolean;
  isActive?: boolean;
}

export interface ReturnPickupAddress {
  companyName: string;
  contactPerson: string;
  contactPhone: string;
  addressLine1: string;
  addressLine2?: string;
  city: string;
  district?: string;
  state: string;
  postalCode: string;
  country: string;
}

export interface StoreConfig {
  // General Store Info & Branding
  storeName: string;
  legalName?: string;
  gstin?: string;
  pan?: string;
  sellerState?: string;
  sellerStateCode?: string;
  invoicePrefix?: string;
  invoiceTerms?: string;
  authorizedSignatory?: string;
  tagline: string;
  supportEmail: string;
  supportPhone: string;
  storeAddress: string;
  currency: string;
  currencySymbol: string;

  // Shipping & Delivery Rules
  shippingMode?: ShippingMode;
  freeShippingThreshold: number;
  standardShippingFee: number;
  estimatedDeliveryDaysMin: number;
  estimatedDeliveryDaysMax: number;
  deliveryPartner: string;

  // Payment & COD Policies
  codEnabled: boolean;
  codMaxLimit: number;
  taxRatePercent: number;
  isTaxInclusive: boolean;

  // Returns & Refunds Policy
  returnsEnabled: boolean;
  returnWindowDays: number;
  minEvidencePhotos: number;
  returnPolicyNotice: string;
  returnUsePrimaryWarehouse?: boolean;
  returnPickupAddress?: ReturnPickupAddress | null;

  // Announcement & Store Alerts
  announcementEnabled: boolean;
  announcementText: string;
  announcementLink: string;
  announcementBgColor: string;
  announcements: AnnouncementItem[];

  // Maintenance Mode
  maintenanceMode: boolean;
  maintenanceNotice: string;
}

export const DEFAULT_STORE_CONFIG: StoreConfig = {
  storeName: "YOX Men's Fashion",
  legalName: "",
  gstin: "",
  pan: "",
  sellerState: "",
  sellerStateCode: "",
  invoicePrefix: "YOX",
  invoiceTerms: "Computer-generated tax invoice. Subject to seller registered jurisdiction.",
  authorizedSignatory: "Authorized Signatory",
  tagline: "Elevate Your Style with Premium Contemporary Apparel",
  supportEmail: "support@yox.com",
  supportPhone: "+91 98765 43210",
  storeAddress: "",
  currency: "INR",
  currencySymbol: "₹",

  shippingMode: 'FREE_ALL',
  freeShippingThreshold: 0,
  standardShippingFee: 0,
  estimatedDeliveryDaysMin: 2,
  estimatedDeliveryDaysMax: 4,
  deliveryPartner: "Priority Express Logistics",

  codEnabled: true,
  codMaxLimit: 5000,
  taxRatePercent: 18,
  isTaxInclusive: true,

  returnsEnabled: true,
  returnWindowDays: 7,
  minEvidencePhotos: 3,
  returnPolicyNotice: "Hassle-free 7-day returns on unworn items with original tags.",

  announcementEnabled: true,
  announcementText: "⚡ Festive Season Exclusive: Get Extra 10% Off with Code YOX10",
  announcementLink: "/shop",
  announcementBgColor: "#000000",
  announcements: [],

  maintenanceMode: false,
  maintenanceNotice: "Store maintenance in progress. We will be back online shortly."
};

export function resolveShippingMode(config?: Partial<StoreConfig> | null): ShippingMode {
  if (
    config?.shippingMode === 'FREE_ALL' ||
    config?.shippingMode === 'FREE_ABOVE_THRESHOLD' ||
    config?.shippingMode === 'FLAT_FEE'
  ) {
    return config.shippingMode;
  }
  const threshold = Number(config?.freeShippingThreshold) || 0;
  const fee = Number(config?.standardShippingFee) || 0;
  return threshold > 0 && fee > 0 ? 'FREE_ABOVE_THRESHOLD' : 'FREE_ALL';
}

export function announcementItems(config: Pick<StoreConfig, 'announcements' | 'announcementText' | 'announcementLink'>): AnnouncementItem[] {
  const listed = (config.announcements || [])
    .map((item) => ({
      text: (item?.text || '').trim(),
      link: (item?.link || '').trim(),
    }))
    .filter((item) => item.text);
  if (listed.length) return listed.slice(0, 8);
  const text = (config.announcementText || '').trim();
  if (!text) return [];
  return [{ text, link: (config.announcementLink || '').trim() }];
}

export function withAnnouncements(config: StoreConfig, items: AnnouncementItem[]): StoreConfig {
  const announcements = items
    .map((item) => ({ text: item.text.trim(), link: (item.link || '').trim() }))
    .filter((item) => item.text)
    .slice(0, 8);
  return {
    ...config,
    announcements,
    announcementText: announcements[0]?.text || '',
    announcementLink: announcements[0]?.link || '',
  };
}

export const settingsApi = {
  getSetting: async <T>(key: string): Promise<T | null> => {
    const response = await apiClient.get<{ success: boolean; data: T }>(`/settings/${key}`);
    return response.data?.data ?? null;
  },
  
  updateSetting: async <T>(key: string, value: T): Promise<T> => {
    const response = await apiClient.put<{ success: boolean; data: T }>(`/settings/${key}`, { value });
    return response.data.data;
  },

  getStoreConfig: async (): Promise<StoreConfig> => {
    const response = await apiClient.get<{ success: boolean; data: StoreConfig }>('/settings/store_config');
    return response.data?.data ?? DEFAULT_STORE_CONFIG;
  },

  getAdminStoreConfig: async (): Promise<StoreConfig> => {
    const response = await apiClient.get<{ success: boolean; data: StoreConfig }>('/settings/store-config/admin');
    return response.data?.data ?? DEFAULT_STORE_CONFIG;
  },

  updateStoreConfig: async (config: Partial<StoreConfig>): Promise<StoreConfig> => {
    const response = await apiClient.put<{ success: boolean; data: StoreConfig }>('/settings/store_config', { value: config });
    return response.data?.data ?? DEFAULT_STORE_CONFIG;
  },

  getShiprocketStatus: async (): Promise<{
    credentialsConfigured: boolean;
    webhookSecretConfigured: boolean;
    warehouseConfigured: boolean;
    warehouseId: string | null;
    pickupLocation: string | null;
    pickupPostcode: string | null;
    verificationStatus: WarehouseVerificationStatus | null;
    lastVerifiedAt: string | null;
    liveVerified: boolean;
    statusLabel: string;
  }> => {
    const response = await apiClient.get<{ data: any }>('/settings/shiprocket-status');
    return response.data?.data;
  },

  getWarehouses: async (): Promise<Warehouse[]> => {
    const response = await apiClient.get<{ success: boolean; data: Warehouse[] }>('/settings/warehouses');
    return response.data?.data ?? [];
  },

  createWarehouse: async (payload: WarehouseInput): Promise<Warehouse> => {
    const response = await apiClient.post<{ success: boolean; data: Warehouse }>('/settings/warehouses', payload);
    return response.data.data;
  },

  updateWarehouse: async (id: string, payload: Partial<WarehouseInput>): Promise<Warehouse> => {
    const response = await apiClient.put<{ success: boolean; data: Warehouse }>(`/settings/warehouses/${id}`, payload);
    return response.data.data;
  },

  setPrimaryWarehouse: async (id: string): Promise<Warehouse> => {
    const response = await apiClient.patch<{ success: boolean; data: Warehouse }>(`/settings/warehouses/${id}/primary`);
    return response.data.data;
  },

  setWarehouseStatus: async (id: string, isActive: boolean): Promise<Warehouse> => {
    const response = await apiClient.patch<{ success: boolean; data: Warehouse }>(`/settings/warehouses/${id}/status`, { isActive });
    return response.data.data;
  },

  verifyWarehouse: async (id: string): Promise<Warehouse> => {
    const response = await apiClient.post<{ success: boolean; data: Warehouse }>(`/settings/warehouses/${id}/verify`);
    return response.data.data;
  },
};
