import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { settingsApi, StoreConfig, DEFAULT_STORE_CONFIG, resolveShippingMode } from '@/api/admin/settings';

interface StoreSettingsState {
  config: StoreConfig;
  isLoading: boolean;
  isSaving: boolean;
  hasLoaded: boolean;
  lastFetchedAt: number | null;

  fetchSettings: (force?: boolean) => Promise<StoreConfig>;
  fetchAdminSettings: () => Promise<StoreConfig>;
  updateSettings: (partial: Partial<StoreConfig>) => Promise<StoreConfig>;
  resetToDefaults: () => Promise<StoreConfig>;

  // Computed / Helper selectors
  getShippingFee: (subtotal: number) => number;
  getRemainingForFreeShipping: (subtotal: number) => number;
  getFreeShippingPercentage: (subtotal: number) => number;
}

export const useStoreSettingsStore = create<StoreSettingsState>()(
  persist(
    (set, get) => ({
      config: DEFAULT_STORE_CONFIG,
      isLoading: false,
      isSaving: false,
      hasLoaded: false,
      lastFetchedAt: null,

      fetchSettings: async (force = false) => {
        const { lastFetchedAt, isLoading } = get();
        // If loaded within the last 15 seconds and not forced, return cached config
        if (!force && lastFetchedAt && Date.now() - lastFetchedAt < 15_000 && get().hasLoaded) {
          return get().config;
        }

        if (isLoading) return get().config;

        set({ isLoading: true });
        try {
          const fresh = await settingsApi.getStoreConfig();
          const merged = {
            ...DEFAULT_STORE_CONFIG,
            ...fresh,
            shippingMode: resolveShippingMode(fresh),
          };
          set({
            config: merged,
            hasLoaded: true,
            lastFetchedAt: Date.now(),
          });
          return merged;
        } catch (error) {
          console.warn('Failed to load store settings, using cached defaults:', error);
          return get().config;
        } finally {
          set({ isLoading: false });
        }
      },

      fetchAdminSettings: async () => {
        set({ isLoading: true });
        try {
          const fresh = await settingsApi.getAdminStoreConfig();
          const merged = {
            ...DEFAULT_STORE_CONFIG,
            ...fresh,
            shippingMode: resolveShippingMode(fresh),
          };
          set({ config: merged, hasLoaded: true, lastFetchedAt: Date.now() });
          return merged;
        } catch (error) {
          console.error('Failed to load protected admin store settings:', error);
          return get().config;
        } finally {
          set({ isLoading: false });
        }
      },

      updateSettings: async (partial: Partial<StoreConfig>) => {
        set({ isSaving: true });
        try {
          const updated = await settingsApi.updateStoreConfig(partial);
          const merged = {
            ...DEFAULT_STORE_CONFIG,
            ...updated,
            shippingMode: resolveShippingMode(updated),
          };
          set({
            config: merged,
            hasLoaded: true,
            lastFetchedAt: Date.now(),
          });
          return merged;
        } finally {
          set({ isSaving: false });
        }
      },

      resetToDefaults: async () => {
        set({ isSaving: true });
        try {
          await settingsApi.updateStoreConfig(DEFAULT_STORE_CONFIG);
          set({
            config: DEFAULT_STORE_CONFIG,
            hasLoaded: true,
            lastFetchedAt: Date.now(),
          });
          return DEFAULT_STORE_CONFIG;
        } finally {
          set({ isSaving: false });
        }
      },

      getShippingFee: (subtotal: number) => {
        const cfg = get().config;
        const mode = resolveShippingMode(cfg);
        const { freeShippingThreshold, standardShippingFee } = cfg;
        if (mode === 'FREE_ALL' || !standardShippingFee || standardShippingFee <= 0) {
          return 0;
        }
        if (mode === 'FLAT_FEE') {
          return standardShippingFee;
        }
        if (freeShippingThreshold <= 0 || subtotal >= freeShippingThreshold) {
          return 0;
        }
        return standardShippingFee;
      },

      getRemainingForFreeShipping: (subtotal: number) => {
        const cfg = get().config;
        const mode = resolveShippingMode(cfg);
        if (mode !== 'FREE_ABOVE_THRESHOLD') return 0;
        const { freeShippingThreshold } = cfg;
        if (!freeShippingThreshold || freeShippingThreshold <= 0) return 0;
        return Math.max(0, freeShippingThreshold - subtotal);
      },

      getFreeShippingPercentage: (subtotal: number) => {
        const cfg = get().config;
        const mode = resolveShippingMode(cfg);
        if (mode !== 'FREE_ABOVE_THRESHOLD') return mode === 'FREE_ALL' ? 100 : 0;
        const { freeShippingThreshold } = cfg;
        if (!freeShippingThreshold || freeShippingThreshold <= 0) return 100;
        return Math.min(100, Math.max(0, Math.round((subtotal / freeShippingThreshold) * 100)));
      },
    }),
    {
      name: 'yox_store_settings',
      version: 3,
      migrate: (persistedState: any, version: number) => {
        if (!version || version < 2) {
          return {
            config: DEFAULT_STORE_CONFIG,
            lastFetchedAt: null,
            hasLoaded: false,
          };
        }
        const config = { ...(persistedState?.config || DEFAULT_STORE_CONFIG) };
        delete config.pan;
        return { ...persistedState, config };
      },
      storage: createJSONStorage(() => (typeof window !== 'undefined' ? localStorage : {
        getItem: () => null,
        setItem: () => {},
        removeItem: () => {},
      })),
      partialize: (state) => {
        const config = { ...state.config };
        delete config.pan;
        return { config, hasLoaded: state.hasLoaded };
      },
    }
  )
);

