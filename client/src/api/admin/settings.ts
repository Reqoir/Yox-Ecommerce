import apiClient from '@/lib/axios';

export interface AnnouncementItem {
  text: string;
  link: string;
}

export type ShippingMode = 'FREE_ALL' | 'FREE_ABOVE_THRESHOLD' | 'FLAT_FEE';

export interface StoreConfig {
  // General Store Info & Branding
  storeName: string;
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
  tagline: "Elevate Your Style with Premium Contemporary Apparel",
  supportEmail: "support@yox.com",
  supportPhone: "+91 98765 43210",
  storeAddress: "YOX Fashion House, BKC, Bandra East, Mumbai, Maharashtra 400051",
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

  updateStoreConfig: async (config: Partial<StoreConfig>): Promise<StoreConfig> => {
    const response = await apiClient.put<{ success: boolean; data: StoreConfig }>('/settings/store_config', { value: config });
    return response.data?.data ?? DEFAULT_STORE_CONFIG;
  },

  getShiprocketStatus: async (): Promise<{
    credentialsConfigured: boolean;
    webhookSecretConfigured: boolean;
    pickupLocation: string;
    pickupPostcode: string;
    liveVerified: boolean;
    statusLabel: string;
  }> => {
    const response = await apiClient.get<{ data: any }>('/settings/shiprocket-status');
    return response.data?.data;
  },
};
