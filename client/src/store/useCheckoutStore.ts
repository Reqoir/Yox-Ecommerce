import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { addressesApi, Address as ApiAddress } from '../lib/api/addresses';
import { useAuthStore } from './useAuthStore';
import { CartItem } from './useCartStore';

export type Address = ApiAddress;

export type PaymentMethod = 'COD' | 'RAZORPAY';

interface OrderDetails {
  orderId: string;
  total: number;
  paymentMethod: PaymentMethod;
  deliveryDate: string;
  itemCount: number;
}

interface CheckoutState {
  addresses: Address[];
  selectedAddressId: string | null;
  paymentMethod: PaymentMethod;
  isAddAddressOpen: boolean;
  isOrderSuccess: boolean;
  lastOrderDetails: OrderDetails | null;
  isLoadingAddresses: boolean;
  directBuyItem: CartItem | null;
  /**
   * True once the checkout page has actually been reached with a live directBuyItem.
   * Distinguishes "abandoned checkout" (add item to cart) from "abandoned the
   * pre-checkout login redirect" (leave the pending intent alone, per spec).
   * Reset to false whenever a new directBuyItem is set. Not persisted.
   */
  directBuyCheckoutReached: boolean;
  /**
   * Order number of an order that was just placed and is being handed off to the
   * order-success page. While set, the checkout page shows a "finalizing" screen
   * instead of the empty-cart state (the cart is cleared before the redirect).
   * Not persisted.
   */
  completingOrderId: string | null;

  // Actions
  fetchAddresses: () => Promise<void>;
  addAddress: (address: Omit<Address, 'id' | 'isDefault'>) => Promise<void>;
  removeAddress: (id: string) => Promise<void>;
  selectAddress: (id: string) => void;
  setPaymentMethod: (method: PaymentMethod) => void;
  setIsAddAddressOpen: (open: boolean) => void;
  setOrderSuccess: (success: boolean, details?: OrderDetails) => void;
  setDirectBuyItem: (item: CartItem | null) => void;
  setDirectBuyCheckoutReached: (reached: boolean) => void;
  setCompletingOrderId: (orderId: string | null) => void;
  resetCheckout: () => void;
}

export const useCheckoutStore = create<CheckoutState>()(
  persist(
    (set, get) => ({
      addresses: [],
      selectedAddressId: null,
      paymentMethod: 'RAZORPAY',
      isAddAddressOpen: false,
      isOrderSuccess: false,
      lastOrderDetails: null,
      isLoadingAddresses: false,
      directBuyItem: null,
      directBuyCheckoutReached: false,
      completingOrderId: null,

      fetchAddresses: async () => {
        try {
          const { isAuthenticated } = useAuthStore.getState();
          if (!isAuthenticated) return;

          set({ isLoadingAddresses: true });
          const fetchedAddresses = await addressesApi.getAddresses();
          
          set((state) => {
            // Keep selected address if it still exists, otherwise select the default or first one
            let newSelectedId = state.selectedAddressId;
            const stillExists = fetchedAddresses.find(a => a.id === newSelectedId);
            
            if (!stillExists && fetchedAddresses.length > 0) {
              const defaultAddr = fetchedAddresses.find(a => a.isDefault);
              newSelectedId = defaultAddr ? defaultAddr.id : fetchedAddresses[0].id;
            }

            return {
              addresses: fetchedAddresses,
              selectedAddressId: newSelectedId,
              isLoadingAddresses: false,
            };
          });
        } catch (error) {
          console.error('Failed to fetch addresses:', error);
          set({ isLoadingAddresses: false });
        }
      },

      addAddress: async (newAddr) => {
        try {
          const added = await addressesApi.addAddress(newAddr);
          set((state) => {
            const updated = [...state.addresses, added];
            return {
              addresses: updated,
              selectedAddressId: added.id, // auto-select new address
            };
          });
        } catch (error) {
          console.error('Failed to add address:', error);
          throw error;
        }
      },

      removeAddress: async (id) => {
        try {
          await addressesApi.deleteAddress(id);
          set((state) => {
            const updated = state.addresses.filter((a) => a.id !== id);
            return {
              addresses: updated,
              selectedAddressId: state.selectedAddressId === id ? (updated[0]?.id || null) : state.selectedAddressId,
            };
          });
        } catch (error) {
          console.error('Failed to remove address:', error);
          throw error;
        }
      },

      selectAddress: (id) => set({ selectedAddressId: id }),

      setPaymentMethod: (method) => set({ paymentMethod: method }),

      setIsAddAddressOpen: (open) => set({ isAddAddressOpen: open }),

      setOrderSuccess: (success, details) => set({ isOrderSuccess: success, lastOrderDetails: details || null }),

      setDirectBuyItem: (item) => set({ directBuyItem: item, directBuyCheckoutReached: false }),

      setDirectBuyCheckoutReached: (reached) => set({ directBuyCheckoutReached: reached }),

      setCompletingOrderId: (orderId) => set({ completingOrderId: orderId }),

      resetCheckout: () => set({ isOrderSuccess: false, lastOrderDetails: null, addresses: [], selectedAddressId: null, directBuyItem: null, directBuyCheckoutReached: false, completingOrderId: null }),
    }),
    {
      name: 'yox-checkout-storage',
      // We don't want to persist addresses as they should be fetched fresh,
      // but we do want to persist paymentMethod, selectedAddressId, and directBuyItem.
      // directBuyCheckoutReached persists alongside directBuyItem so the abandonment
      // guard still works correctly if the tab is closed and reopened after checkout
      // was reached but before the purchase completed.
      partialize: (state) => ({
        paymentMethod: state.paymentMethod,
        selectedAddressId: state.selectedAddressId,
        directBuyItem: state.directBuyItem,
        directBuyCheckoutReached: state.directBuyCheckoutReached,
      }),
    }
  )
);
