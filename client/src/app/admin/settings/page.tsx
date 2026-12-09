'use client';

import React, { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import {
  Store,
  Truck,
  CreditCard,
  RotateCcw,
  Megaphone,
  Save,
  Undo2,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  Sparkles,
  Phone,
  Mail,
  MapPin,
  Banknote,
  Percent,
  Clock,
  ExternalLink,
  ShieldCheck,
  Eye,
  Camera,
  Layers,
  ShoppingBag,
  Info,
  Sliders,
  Check,
  Loader2,
  Key,
  Lock,
  Shield,
  Copy,
} from 'lucide-react';
import { toast } from 'sonner';
import { announcementItems, AnnouncementItem, withAnnouncements } from '@/api/admin/settings';
import { useConfirmDialog } from '@/components/ui/confirm-dialog';
import { useStoreSettingsStore } from '@/store/useStoreSettingsStore';
import { useAdminAuthStore } from '@/store/useAdminAuthStore';
import { AdminChangePasswordCard } from '@/components/admin/AdminChangePasswordCard';
import { AdminCredentialsCard } from '@/components/admin/AdminCredentialsCard';
import { WarehouseManager } from '@/components/admin/WarehouseManager';
import { StoreConfig, DEFAULT_STORE_CONFIG, resolveShippingMode, settingsApi, type ShippingMode, type WarehouseVerificationStatus } from '@/api/admin/settings';
import { getApiBaseUrl } from '@/lib/axios';
import { offersApi, Offer } from '@/api/admin/offers';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { resolveTopBarColor, TOPBAR_COLOR_OPTIONS } from '@/components/layout/top-bar';
import { useUnsavedChanges } from '@/components/admin/unsaved-changes';

type SettingsTab = 'general' | 'shipping' | 'payments' | 'returns' | 'announcement' | 'security';

export default function AdminSettingsPage() {
  const { ask: askConfirm, dialog: confirmDialog } = useConfirmDialog();
  const { config, isLoading, isSaving, fetchAdminSettings, updateSettings, resetToDefaults } = useStoreSettingsStore();
  const { user } = useAdminAuthStore();

  const [activeTab, setActiveTab] = useState<SettingsTab>('general');
  const [formData, setFormData] = useState<StoreConfig>(config);
  const [hasInitialized, setHasInitialized] = useState(false);
  const [activeOffers, setActiveOffers] = useState<Offer[]>([]);
  const [previewSlide, setPreviewSlide] = useState(0);

  // Check URL query param for direct tab navigation (e.g. /admin/settings?tab=security)
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const tabParam = params.get('tab') as SettingsTab;
      if (tabParam && ['general', 'shipping', 'payments', 'returns', 'announcement', 'security'].includes(tabParam)) {
        setActiveTab(tabParam);
      }
    }
  }, []);


  // Load active offers for banner action destination selector
  useEffect(() => {
    offersApi.getAll({ isActive: true })
      .then((res) => {
        const list = (res.data || []).filter((o) => o.isActive);
        if (list.length > 0) {
          setActiveOffers(list);
        } else {
          offersApi.getActive().then((offers) => setActiveOffers(offers || []));
        }
      })
      .catch(() => {
        offersApi.getActive()
          .then((offers) => setActiveOffers(offers || []))
          .catch((err) => console.error('Failed to load active offers for announcement selector', err));
      });
  }, []);

  const messageRows: AnnouncementItem[] = formData.announcements?.length
    ? formData.announcements
    : announcementItems(formData).length
      ? announcementItems(formData)
      : [{ text: '', link: '' }];

  const savedMessages = announcementItems(formData);

  useEffect(() => {
    if (savedMessages.length < 2) {
      setPreviewSlide(0);
      return;
    }
    const timer = window.setInterval(() => {
      setPreviewSlide((current) => (current + 1) % savedMessages.length);
    }, 4000);
    return () => window.clearInterval(timer);
  }, [savedMessages.length, formData.announcementText]);

  const setMessageRows = (rows: AnnouncementItem[]) => {
    const next = rows.slice(0, 8);
    const first = next.find((row) => row.text.trim());
    setFormData((prev) => ({
      ...prev,
      announcements: next,
      announcementText: first?.text.trim() || '',
      announcementLink: first?.link.trim() || '',
    }));
  };

  // Helper to compare configs field-by-field safely without serialization or key-order glitches
  const areConfigsEqual = (a: StoreConfig, b: StoreConfig): boolean => {
    if (!a || !b) return a === b;
    const keys: (keyof StoreConfig)[] = [
      'storeName', 'legalName', 'gstin', 'pan', 'sellerState', 'sellerStateCode',
      'invoicePrefix', 'invoiceTerms', 'authorizedSignatory',
      'tagline', 'supportEmail', 'supportPhone', 'storeAddress',
      'currency', 'currencySymbol', 'shippingMode', 'freeShippingThreshold', 'standardShippingFee',
      'estimatedDeliveryDaysMin', 'estimatedDeliveryDaysMax', 'deliveryPartner',
      'codEnabled', 'codMaxLimit', 'taxRatePercent', 'isTaxInclusive',
      'returnsEnabled', 'returnWindowDays', 'minEvidencePhotos', 'returnPolicyNotice', 'returnUsePrimaryWarehouse',
      'announcementEnabled', 'announcementBgColor',
      'maintenanceMode', 'maintenanceNotice'
    ];
    return keys.every((key) => a[key] === b[key])
      && JSON.stringify(a.returnPickupAddress ?? null) === JSON.stringify(b.returnPickupAddress ?? null)
      && JSON.stringify(announcementItems(a)) === JSON.stringify(announcementItems(b));
  };

  const [shiprocketStatus, setShiprocketStatus] = useState<{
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
  } | null>(null);

  const refreshShiprocketStatus = () => {
    settingsApi.getShiprocketStatus().then((st) => {
      if (st) setShiprocketStatus(st);
    }).catch(() => {});
  };

  // Sync form state when config loads from server (run once on mount)
  useEffect(() => {
    fetchAdminSettings().then((fresh) => {
      setFormData(fresh);
      setHasInitialized(true);
    });
    refreshShiprocketStatus();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Track dirty state
  const isDirty = useMemo(() => {
    return !areConfigsEqual(formData, config);
  }, [formData, config]);

  // Warn before browser refresh/close when unsaved changes exist
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!isDirty) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty]);

  const handleChange = <K extends keyof StoreConfig>(key: K, value: StoreConfig[K]) => {
    setFormData((prev) => ({
      ...prev,
      [key]: value,
    }));
  };

  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');

  const handleSave = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (saveState === 'saving') return;

    setSaveState('saving');
    try {
      const fresh = await updateSettings(withAnnouncements(formData, messageRows));
      setFormData(fresh);
      setSaveState('saved');
      toast.success('Store settings saved successfully!', {
        description: 'Customer storefront policies and thresholds have been updated in real-time.',
      });
      setTimeout(() => {
        setSaveState('idle');
      }, 1400);
    } catch (error: any) {
      console.error('Failed to save settings:', error);
      setSaveState('idle');
      toast.error('Failed to save store settings. Please check your connection.');
    }
  };

  // Block sidebar/header navigation, logout and refresh while settings have unsaved changes
  useUnsavedChanges({
    label: 'store settings',
    isDirty: hasInitialized && isDirty,
    onSave: () => handleSave(),
  });

  const handleResetDefaults = async () => {
    const confirmed = await askConfirm({
      title: 'Reset store settings?',
      description: 'This restores every store setting to the default operational values.',
      confirmLabel: 'Reset settings',
      destructive: true,
    });
    if (!confirmed) return;
    try {
      setSaveState('saving');
      const reset = await resetToDefaults();
      setFormData(reset);
      setSaveState('saved');
      toast.success('Settings restored to defaults!');
      setTimeout(() => {
        setSaveState('idle');
      }, 1400);
    } catch (err) {
      setSaveState('idle');
      toast.error('Failed to reset settings.');
    }
  };

  const handleDiscard = async () => {
    if (isDirty) {
      const confirmed = await askConfirm({
        title: 'Discard unsaved changes?',
        description: 'This will restore the last saved store settings. Warehouse configurations are saved independently and will not be affected.',
        confirmLabel: 'Discard changes',
        destructive: true,
      });
      if (!confirmed) return;
    }
    setFormData(config);
    setSaveState('idle');
    toast.info('Changes discarded');
  };

  // Preview computations
  const activeShippingMode = resolveShippingMode(formData);
  const previewSampleSubtotal = 499;
  const previewFreeRemaining =
    activeShippingMode === 'FREE_ABOVE_THRESHOLD' && formData.freeShippingThreshold > 0
      ? Math.max(0, formData.freeShippingThreshold - previewSampleSubtotal)
      : 0;
  const previewProgress =
    activeShippingMode === 'FREE_ABOVE_THRESHOLD' && formData.freeShippingThreshold > 0
      ? Math.min(100, Math.round((previewSampleSubtotal / formData.freeShippingThreshold) * 100))
      : activeShippingMode === 'FREE_ALL'
        ? 100
        : 0;
  const previewShippingFee =
    activeShippingMode === 'FREE_ALL' || formData.standardShippingFee <= 0
      ? 0
      : activeShippingMode === 'FLAT_FEE'
        ? formData.standardShippingFee
        : previewFreeRemaining === 0
          ? 0
          : formData.standardShippingFee;

  return (
    <div className="space-y-8 animate-in fade-in duration-300 pb-12 max-w-[1400px]">
      {confirmDialog}
      {/* Top Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b pb-6">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <h1 className="text-2xl md:text-3xl font-extrabold tracking-tight text-foreground">Store Settings</h1>
            <Badge variant="outline" className="bg-primary/5 text-primary border-primary/20 font-mono text-xs">
              Live E-Commerce Engine
            </Badge>
          </div>
          <p className="text-muted-foreground text-sm">
            Manage store identity, dynamic shipping thresholds, payment policies, return rules, and storefront announcements.
          </p>
        </div>

        {/* Global Overview Pills & Actions */}
        <div className="flex items-center gap-2.5 flex-wrap">
          {/* Real-time sync status pill */}
          {saveState === 'saving' ? (
            <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-primary/10 text-primary border border-primary/20 text-xs font-semibold">
              <Loader2 size={13} className="animate-spin" />
              <span>Saving...</span>
            </div>
          ) : saveState === 'saved' ? (
            <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 text-xs font-semibold">
              <CheckCircle2 size={13} className="text-emerald-500" />
              <span>Settings Synced</span>
            </div>
          ) : isDirty ? (
            <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20 text-xs font-semibold">
              <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
              <span>Unsaved changes</span>
            </div>
          ) : (
            <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-muted/60 text-muted-foreground border text-xs font-medium">
              <Check size={12} className="text-emerald-500" />
              <span>All settings up to date</span>
            </div>
          )}

          <Link
            href="/"
            target="_blank"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border bg-card text-xs font-semibold text-muted-foreground hover:text-foreground hover:bg-muted transition-colors shadow-2xs"
          >
            <span>Customer Storefront</span>
            <ExternalLink size={12} />
          </Link>

          {isDirty && (
            <button
              type="button"
              onClick={handleDiscard}
              disabled={saveState === 'saving'}
              className="px-3 py-1.5 text-xs font-semibold text-rose-600 hover:text-rose-700 border border-rose-200 dark:border-rose-900 rounded-xl hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors"
            >
              Discard
            </button>
          )}

          <button
            type="button"
            onClick={handleResetDefaults}
            disabled={saveState === 'saving'}
            className="px-3 py-1.5 text-xs font-semibold text-muted-foreground hover:text-foreground border rounded-xl hover:bg-muted transition-colors disabled:opacity-50"
          >
            Reset Defaults
          </button>

          <button
            type="button"
            onClick={() => handleSave()}
            disabled={saveState === 'saving' || (!isDirty && saveState !== 'saved')}
            className={`flex items-center gap-2 px-4 py-1.5 rounded-xl text-xs font-bold transition-all shadow-xs ${
              saveState === 'saved'
                ? 'bg-emerald-600 text-white shadow-emerald-500/20'
                : isDirty
                ? 'bg-primary text-primary-foreground hover:bg-primary/90 shadow-primary/20 cursor-pointer'
                : 'bg-muted text-muted-foreground cursor-not-allowed opacity-60'
            }`}
          >
            {saveState === 'saving' ? (
              <>
                <Loader2 size={13} className="animate-spin" />
                <span>Saving...</span>
              </>
            ) : saveState === 'saved' ? (
              <>
                <Check size={13} />
                <span>Saved!</span>
              </>
            ) : (
              <>
                <Save size={13} />
                <span>Save Settings</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Main Multi-Tab Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left Column: Tabs Navigation & Settings Form */}
        <div className="lg:col-span-8 space-y-6">
          {/* Custom Tabs Header */}
          <div className="flex items-center gap-1.5 bg-muted/60 p-1.5 rounded-2xl border overflow-x-auto no-scrollbar sm:flex-wrap">
            <button
              type="button"
              onClick={() => setActiveTab('general')}
              className={`flex items-center gap-2 px-3.5 sm:px-4 py-2.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap shrink-0 ${
                activeTab === 'general'
                  ? 'bg-card text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground hover:bg-card/50'
              }`}
            >
              <Store size={15} className={activeTab === 'general' ? 'text-primary' : ''} />
              <span>Identity & Contact</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('shipping')}
              className={`flex items-center gap-2 px-3.5 sm:px-4 py-2.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap shrink-0 ${
                activeTab === 'shipping'
                  ? 'bg-card text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground hover:bg-card/50'
              }`}
            >
              <Truck size={15} className={activeTab === 'shipping' ? 'text-primary' : ''} />
              <span>Shipping & Delivery</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('payments')}
              className={`flex items-center gap-2 px-3.5 sm:px-4 py-2.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap shrink-0 ${
                activeTab === 'payments'
                  ? 'bg-card text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground hover:bg-card/50'
              }`}
            >
              <CreditCard size={15} className={activeTab === 'payments' ? 'text-primary' : ''} />
              <span>Payments & COD</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('returns')}
              className={`flex items-center gap-2 px-3.5 sm:px-4 py-2.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap shrink-0 ${
                activeTab === 'returns'
                  ? 'bg-card text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground hover:bg-card/50'
              }`}
            >
              <RotateCcw size={15} className={activeTab === 'returns' ? 'text-primary' : ''} />
              <span>Returns & Policy</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('announcement')}
              className={`flex items-center gap-2 px-3.5 sm:px-4 py-2.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap shrink-0 ${
                activeTab === 'announcement'
                  ? 'bg-card text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground hover:bg-card/50'
              }`}
            >
              <Megaphone size={15} className={activeTab === 'announcement' ? 'text-primary' : ''} />
              <span>Announcement Bar</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('security')}
              className={`flex items-center gap-2 px-3.5 sm:px-4 py-2.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap shrink-0 ${
                activeTab === 'security'
                  ? 'bg-card text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground hover:bg-card/50'
              }`}
            >
              <Key size={15} className={activeTab === 'security' ? 'text-primary' : ''} />
              <span>Security & Password</span>
            </button>
          </div>


          {/* TAB 1: General Store Identity & Contact */}
          {activeTab === 'general' && (
            <div className="space-y-6 animate-in fade-in-50 duration-200">
              <Card className="rounded-2xl border shadow-xs">
                <CardHeader className="pb-4">
                  <div className="flex items-center gap-2.5">
                    <div className="p-2 rounded-xl bg-primary/10 text-primary">
                      <Store size={18} />
                    </div>
                    <div>
                      <CardTitle className="text-base font-bold">Store Brand & Identity</CardTitle>
                      <CardDescription className="text-xs">
                        Configure customer-facing brand name, tagline, and regional defaults.
                      </CardDescription>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-foreground">Store Name</label>
                      <input
                        type="text"
                        value={formData.storeName}
                        onChange={(e) => handleChange('storeName', e.target.value)}
                        placeholder="e.g. YOX Men's Fashion"
                        className="w-full px-3.5 py-2.5 text-sm bg-card border rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-foreground">Currency Symbol & Code</label>
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="text"
                          value={formData.currencySymbol}
                          onChange={(e) => handleChange('currencySymbol', e.target.value)}
                          placeholder="e.g. ₹"
                          className="w-full px-3.5 py-2.5 text-sm bg-card border rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all font-mono"
                        />
                        <input
                          type="text"
                          value={formData.currency}
                          onChange={(e) => handleChange('currency', e.target.value)}
                          placeholder="e.g. INR"
                          className="w-full px-3.5 py-2.5 text-sm bg-card border rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all font-mono uppercase"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-foreground">Brand Tagline & Mission</label>
                    <input
                      type="text"
                      value={formData.tagline}
                      onChange={(e) => handleChange('tagline', e.target.value)}
                      placeholder="e.g. Elevate Your Style with Premium Contemporary Apparel"
                      className="w-full px-3.5 py-2.5 text-sm bg-card border rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all"
                    />
                    <p className="text-[11px] text-muted-foreground">
                      Displayed on the storefront footer, meta tags, and welcome messages.
                    </p>
                  </div>
                </CardContent>
              </Card>

              <Card className="rounded-2xl border shadow-xs">
                <CardHeader className="pb-4">
                  <div className="flex items-center gap-2.5">
                    <div className="p-2 rounded-xl bg-blue-500/10 text-blue-600 dark:text-blue-400">
                      <Phone size={18} />
                    </div>
                    <div>
                      <CardTitle className="text-base font-bold">Customer Support & Headquarters</CardTitle>
                      <CardDescription className="text-xs">
                        Official contact channels displayed across the top bar, footer, and emails.
                      </CardDescription>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-foreground flex items-center gap-1.5">
                        <Mail size={13} className="text-muted-foreground" />
                        <span>Support Email Address</span>
                      </label>
                      <input
                        type="email"
                        value={formData.supportEmail}
                        onChange={(e) => handleChange('supportEmail', e.target.value)}
                        placeholder="e.g. support@yox.com"
                        className="w-full px-3.5 py-2.5 text-sm bg-card border rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-foreground flex items-center gap-1.5">
                        <Phone size={13} className="text-muted-foreground" />
                        <span>Support Hotline / Phone</span>
                      </label>
                      <input
                        type="text"
                        value={formData.supportPhone}
                        onChange={(e) => handleChange('supportPhone', e.target.value)}
                        placeholder="e.g. +91 98765 43210"
                        className="w-full px-3.5 py-2.5 text-sm bg-card border rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all font-mono"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-foreground flex items-center gap-1.5">
                      <MapPin size={13} className="text-muted-foreground" />
                      <span>Official Business / Studio Address</span>
                    </label>
                    <textarea
                      rows={2}
                      value={formData.storeAddress}
                      onChange={(e) => handleChange('storeAddress', e.target.value)}
                      placeholder="e.g. YOX INTERNATIONAL PVT LTD, Room No. 44-958, Mele Chovva, Kannur, Kerala 670006"
                      className="w-full px-3.5 py-2.5 text-sm bg-card border rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all resize-none"
                    />
                    <p className="text-[11px] text-muted-foreground">
                      Displayed publicly on your storefront footer, About page, and tax invoices. Dispatch pickup warehouses are managed separately under Shipping &amp; Delivery.
                    </p>
                  </div>

                  {/* Legal & GST Invoice Identity */}
                  <div className="border-t pt-4 space-y-3">
                    <div>
                      <span className="text-xs font-bold text-foreground block">Tax &amp; Invoice Business Identity</span>
                      <p className="text-[11px] text-muted-foreground">
                        Used as the single source of truth on all issued YOX Tax Invoices. Past invoices preserve their original snapshot.
                      </p>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                      <div className="space-y-1 md:col-span-2">
                        <label className="text-xs font-semibold text-foreground">Registered Legal Business Name</label>
                        <input
                          type="text"
                          value={formData.legalName || ''}
                          onChange={(e) => handleChange('legalName', e.target.value)}
                          placeholder="e.g. YOX INTERNATIONAL PVT LTD"
                          className="w-full px-3 py-2 text-sm bg-card border rounded-xl"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-xs font-semibold text-foreground">GSTIN (15-character)</label>
                        <input
                          type="text"
                          maxLength={15}
                          value={formData.gstin || ''}
                          onChange={(e) => handleChange('gstin', e.target.value.toUpperCase())}
                          placeholder="e.g. 32AAACY1234F1Z5"
                          className="w-full px-3 py-2 text-sm bg-card border rounded-xl font-mono uppercase"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-xs font-semibold text-foreground">PAN (10-character)</label>
                        <input
                          type="text"
                          maxLength={10}
                          value={formData.pan || ''}
                          onChange={(e) => handleChange('pan', e.target.value.toUpperCase())}
                          placeholder="e.g. AAACY1234F"
                          className="w-full px-3 py-2 text-sm bg-card border rounded-xl font-mono uppercase"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-xs font-semibold text-foreground">Registered State</label>
                        <input
                          type="text"
                          value={formData.sellerState || ''}
                          onChange={(e) => handleChange('sellerState', e.target.value)}
                          placeholder="e.g. Kerala"
                          className="w-full px-3 py-2 text-sm bg-card border rounded-xl"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-xs font-semibold text-foreground">GST State Code (2-digit)</label>
                        <input
                          type="text"
                          maxLength={2}
                          value={formData.sellerStateCode || ''}
                          onChange={(e) => handleChange('sellerStateCode', e.target.value.replace(/\D/g, '').slice(0, 2))}
                          placeholder="e.g. 32"
                          className="w-full px-3 py-2 text-sm bg-card border rounded-xl font-mono"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-xs font-semibold text-foreground">Invoice Number Prefix</label>
                        <input
                          type="text"
                          maxLength={12}
                          value={formData.invoicePrefix || 'YOX'}
                          onChange={(e) => handleChange('invoicePrefix', e.target.value.toUpperCase())}
                          placeholder="YOX"
                          className="w-full px-3 py-2 text-sm bg-card border rounded-xl font-mono uppercase"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-xs font-semibold text-foreground">Authorized Signatory Label</label>
                        <input
                          type="text"
                          value={formData.authorizedSignatory || ''}
                          onChange={(e) => handleChange('authorizedSignatory', e.target.value)}
                          placeholder="Authorized Signatory"
                          className="w-full px-3 py-2 text-sm bg-card border rounded-xl"
                        />
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>
          )}

          {/* TAB 2: Shipping, Logistics & Delivery */}
          {activeTab === 'shipping' && (
            <div className="space-y-6 animate-in fade-in-50 duration-200">
              <Card className="rounded-2xl border shadow-xs">
                <CardHeader className="pb-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <div className="p-2 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                        <Truck size={18} />
                      </div>
                      <div>
                        <CardTitle className="text-base font-bold">Free Shipping Threshold & Delivery Fee</CardTitle>
                        <CardDescription className="text-xs">
                          Orders meeting or exceeding this threshold dynamically receive 100% Free Shipping.
                        </CardDescription>
                      </div>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-5">
                  <div className="space-y-2">
                    <label className="text-xs font-bold text-foreground block">
                      Shipping Mode
                    </label>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                      {(
                        [
                          {
                            mode: 'FREE_ALL',
                            title: 'Free Shipping on All Orders',
                            desc: 'Shipping is always ₹0 regardless of order value.',
                          },
                          {
                            mode: 'FREE_ABOVE_THRESHOLD',
                            title: 'Free Shipping Above Threshold',
                            desc: 'Charge delivery fee below threshold; free at or above it.',
                          },
                          {
                            mode: 'FLAT_FEE',
                            title: 'Flat Delivery Fee',
                            desc: 'Charge the standard delivery fee on every order.',
                          },
                        ] as { mode: ShippingMode; title: string; desc: string }[]
                      ).map((opt) => {
                        const isSelected = activeShippingMode === opt.mode;
                        return (
                          <button
                            key={opt.mode}
                            type="button"
                            onClick={() => {
                              handleChange('shippingMode', opt.mode);
                              if (opt.mode === 'FREE_ABOVE_THRESHOLD' && formData.freeShippingThreshold <= 0) {
                                handleChange('freeShippingThreshold', 699);
                              }
                            }}
                            className={`text-left p-3 rounded-xl border transition-all ${
                              isSelected
                                ? 'border-primary bg-primary/5 ring-2 ring-primary/20'
                                : 'border-border bg-card hover:bg-muted/40'
                            }`}
                          >
                            <div className="text-xs font-bold text-foreground">{opt.title}</div>
                            <div className="text-[11px] text-muted-foreground mt-0.5">{opt.desc}</div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {activeShippingMode !== 'FREE_ALL' && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {activeShippingMode === 'FREE_ABOVE_THRESHOLD' && (
                        <div className="space-y-1.5">
                          <label className="text-xs font-bold text-foreground">
                            Free Shipping Threshold ({formData.currencySymbol})
                          </label>
                          <div className="relative">
                            <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground font-bold">
                              {formData.currencySymbol}
                            </span>
                            <input
                              type="number"
                              min={1}
                              step={10}
                              value={formData.freeShippingThreshold}
                              onChange={(e) => handleChange('freeShippingThreshold', Number(e.target.value) || 0)}
                              className="w-full pl-8 pr-4 py-2.5 text-sm bg-card border rounded-xl font-mono font-bold focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all"
                            />
                          </div>
                          {/* Preset Buttons */}
                          <div className="flex items-center gap-1.5 pt-1">
                            <span className="text-[10px] text-muted-foreground font-semibold">Presets:</span>
                            {[499, 699, 899, 999, 1499].map((amt) => (
                              <button
                                key={amt}
                                type="button"
                                onClick={() => handleChange('freeShippingThreshold', amt)}
                                className={`text-[10px] px-2 py-0.5 rounded-md font-mono transition-colors ${
                                  formData.freeShippingThreshold === amt
                                    ? 'bg-primary text-primary-foreground font-bold'
                                    : 'bg-muted hover:bg-muted/80 text-foreground'
                                }`}
                              >
                                ₹{amt}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      <div className="space-y-1.5">
                        <label className="text-xs font-bold text-foreground">
                          Standard Delivery Charge ({formData.currencySymbol})
                        </label>
                        <div className="relative">
                          <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground font-bold">
                            {formData.currencySymbol}
                          </span>
                          <input
                            type="number"
                            min={0}
                            step={5}
                            value={formData.standardShippingFee}
                            onChange={(e) => handleChange('standardShippingFee', Number(e.target.value) || 0)}
                            className="w-full pl-8 pr-4 py-2.5 text-sm bg-card border rounded-xl font-mono font-bold focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all"
                          />
                        </div>
                        <p className="text-[11px] text-muted-foreground">
                          {activeShippingMode === 'FLAT_FEE'
                            ? 'Charged on every order regardless of subtotal.'
                            : 'Charged on orders whose subtotal is below the Free Shipping threshold.'}
                        </p>
                      </div>
                    </div>
                  )}

                  <div className="p-3.5 rounded-xl bg-muted/40 border text-xs text-muted-foreground space-y-1">
                    <div className="flex items-center gap-1.5 font-semibold text-foreground">
                      <Info size={14} className="text-primary" />
                      <span>Live Customer Impact</span>
                    </div>
                    <p>
                      {activeShippingMode === 'FREE_ALL' ? (
                        <>All orders receive <strong>100% Free Shipping</strong> nationwide (₹0 delivery charge).</>
                      ) : activeShippingMode === 'FLAT_FEE' ? (
                        <>Every order will be charged a flat <strong>{formData.currencySymbol}{formData.standardShippingFee}</strong> delivery fee.</>
                      ) : (
                        <>When customer bag is below <strong>{formData.currencySymbol}{formData.freeShippingThreshold}</strong>, Cart and Checkout will automatically display a progress bar and add <strong>{formData.currencySymbol}{formData.standardShippingFee}</strong> delivery fee.</>
                      )}
                    </p>
                  </div>
                </CardContent>
              </Card>

              <Card className="rounded-2xl border shadow-xs">
                <CardHeader className="pb-4">
                  <div className="flex items-center gap-2.5">
                    <div className="p-2 rounded-xl bg-purple-500/10 text-purple-600 dark:text-purple-400">
                      <Clock size={18} />
                    </div>
                    <div>
                      <CardTitle className="text-base font-bold">Estimated Delivery Timeframe</CardTitle>
                      <CardDescription className="text-xs">
                        Displayed on checkout and order confirmation receipts.
                      </CardDescription>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-foreground">Minimum Delivery (Days)</label>
                      <input
                        type="number"
                        min={1}
                        max={14}
                        value={formData.estimatedDeliveryDaysMin}
                        onChange={(e) => handleChange('estimatedDeliveryDaysMin', Number(e.target.value) || 1)}
                        className="w-full px-3.5 py-2.5 text-sm bg-card border rounded-xl font-mono font-bold focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-foreground">Maximum Delivery (Days)</label>
                      <input
                        type="number"
                        min={1}
                        max={30}
                        value={formData.estimatedDeliveryDaysMax}
                        onChange={(e) => handleChange('estimatedDeliveryDaysMax', Number(e.target.value) || 1)}
                        className="w-full px-3.5 py-2.5 text-sm bg-card border rounded-xl font-mono font-bold focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary"
                      />
                    </div>

                    <div className="space-y-1.5 sm:col-span-1">
                      <label className="text-xs font-bold text-foreground">Primary Courier Partner</label>
                      <input
                        type="text"
                        value={formData.deliveryPartner}
                        onChange={(e) => handleChange('deliveryPartner', e.target.value)}
                        placeholder="e.g. Delhivery / BlueDart Express"
                        className="w-full px-3.5 py-2.5 text-sm bg-card border rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary"
                      />
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* Warehouse & Pickup Locations (Persisted Backend Management) */}
              <WarehouseManager onWarehouseMutated={refreshShiprocketStatus} />

              {/* Shiprocket Automated Courier Logistics Integration */}
              <Card className="rounded-2xl border shadow-xs bg-gradient-to-br from-card via-card to-purple-500/5">
                <CardHeader className="pb-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <div className="p-2 rounded-xl bg-purple-500/10 text-purple-600 dark:text-purple-400">
                        <Truck size={18} />
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <CardTitle className="text-base font-bold">Shiprocket Courier Logistics</CardTitle>
                          <span
                            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                              shiprocketStatus?.credentialsConfigured
                                ? 'bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-500/20'
                                : 'bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/20'
                            }`}
                          >
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${
                                shiprocketStatus?.credentialsConfigured ? 'bg-blue-500' : 'bg-amber-500'
                              }`}
                            />
                            {shiprocketStatus?.statusLabel || 'Checking Configuration...'}
                          </span>
                        </div>
                        <CardDescription className="text-xs">
                          Server-managed courier dispatch, AWB assignment, pickup requests, and tracking webhooks via Shiprocket API.
                        </CardDescription>
                      </div>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                    <div className="p-3.5 rounded-xl bg-muted/40 border space-y-1">
                      <span className="text-[10px] uppercase font-bold text-muted-foreground block tracking-wider">
                        Courier Provider Integration
                      </span>
                      <p className="font-bold text-foreground">{formData.deliveryPartner || 'Shiprocket Courier API'}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {shiprocketStatus?.credentialsConfigured
                          ? 'API credentials are configured securely on the server (never exposed to browsers).'
                          : 'Shiprocket credentials are not configured on the server yet.'}
                      </p>
                    </div>

                    <div className="p-3.5 rounded-xl bg-muted/40 border space-y-1">
                      <span className="text-[10px] uppercase font-bold text-muted-foreground block tracking-wider">
                        Active Primary Pickup Location
                      </span>
                      {shiprocketStatus?.warehouseConfigured && shiprocketStatus.pickupLocation ? (
                        <>
                          <p className="font-bold text-foreground font-mono">
                            {shiprocketStatus.pickupLocation}
                            {shiprocketStatus.pickupPostcode ? ` (${shiprocketStatus.pickupPostcode})` : ''}
                          </p>
                          <p className="text-[11px] text-muted-foreground">
                            Sent in Shiprocket shipment booking requests. Managed in Warehouse &amp; Pickup Locations above.
                          </p>
                        </>
                      ) : (
                        <>
                          <p className="font-bold text-amber-700 dark:text-amber-400">No pickup warehouse configured</p>
                          <p className="text-[11px] text-muted-foreground">
                            Configure and activate a primary pickup warehouse above before booking Shiprocket shipments.
                          </p>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Webhook Endpoint Info */}
                  <div className="p-3.5 rounded-xl bg-card border space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-foreground flex items-center gap-1.5">
                        <Sparkles size={13} className="text-purple-600" />
                        Shiprocket Real-Time Tracking Webhook URL
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const url = `${getApiBaseUrl()}/shipments/webhook/courier`;
                          navigator.clipboard.writeText(url);
                          toast.success('Webhook URL copied to clipboard');
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary hover:underline cursor-pointer"
                      >
                        <Copy size={11} />
                        <span>Copy URL</span>
                      </button>
                    </div>
                    <code className="block p-2 rounded-lg bg-muted text-[11px] font-mono text-muted-foreground break-all select-all">
                      {getApiBaseUrl()}/shipments/webhook/courier
                    </code>
                    <p className="text-[10px] text-muted-foreground leading-relaxed">
                      Shiprocket pushes signed tracking updates (IN_TRANSIT, OUT_FOR_DELIVERY, DELIVERED, RTO) to this endpoint.
                      {shiprocketStatus
                        ? shiprocketStatus.webhookSecretConfigured
                          ? ' Webhook secret authentication is enabled on the server.'
                          : ' Warning: SHIPROCKET_WEBHOOK_SECRET is not set on the server.'
                        : ''}
                    </p>
                  </div>

                  {/* Automated Workflow Checklist */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 text-[11px]">
                    <div className="flex items-center gap-2 text-foreground font-medium">
                      <CheckCircle2 size={13} className="text-emerald-500 shrink-0" />
                      <span>AWB & courier booking attempted when admin confirms an order</span>
                    </div>
                    <div className="flex items-center gap-2 text-foreground font-medium">
                      <CheckCircle2 size={13} className="text-emerald-500 shrink-0" />
                      <span>
                        {shiprocketStatus?.pickupLocation
                          ? `Pickup requested using nickname "${shiprocketStatus.pickupLocation}"`
                          : 'Requires an active primary pickup warehouse'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-foreground font-medium">
                      <CheckCircle2 size={13} className="text-emerald-500 shrink-0" />
                      <span>Reverse doorstep pickup requested on return approval</span>
                    </div>
                    <div className="flex items-center gap-2 text-foreground font-medium">
                      <CheckCircle2 size={13} className="text-emerald-500 shrink-0" />
                      <span>Authorized invoice & shipping label generation</span>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>
          )}

          {/* TAB 3: Payments, Taxes & COD */}
          {activeTab === 'payments' && (
            <div className="space-y-6 animate-in fade-in-50 duration-200">
              <Card className="rounded-2xl border shadow-xs">
                <CardHeader className="pb-4">
                  <div className="flex items-center gap-2.5">
                    <div className="p-2 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400">
                      <Banknote size={18} />
                    </div>
                    <div>
                      <CardTitle className="text-base font-bold">Cash on Delivery (COD) Controls</CardTitle>
                      <CardDescription className="text-xs">
                        Control risk by enabling/disabling cash on delivery or capping order amounts.
                      </CardDescription>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-5">
                  <div className="flex items-center justify-between p-4 rounded-xl border bg-card/60">
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-sm text-foreground">Allow Cash on Delivery</span>
                        {formData.codEnabled ? (
                          <Badge className="bg-emerald-500/10 text-emerald-600 border-emerald-500/20 text-[10px]">
                            ACTIVE
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="text-rose-600 border-rose-200 text-[10px]">
                            DISABLED
                          </Badge>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        When disabled, customers at checkout will only see online payment options (Razorpay/UPI).
                      </p>
                    </div>

                    <label className="relative inline-flex items-center cursor-pointer">
                      <input
                        type="checkbox"
                        checked={formData.codEnabled}
                        onChange={(e) => handleChange('codEnabled', e.target.checked)}
                        className="sr-only peer"
                      />
                      <div className="w-11 h-6 bg-muted peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-emerald-600"></div>
                    </label>
                  </div>

                  {formData.codEnabled && (
                    <div className="space-y-1.5 pt-2">
                      <label className="text-xs font-bold text-foreground">
                        Maximum Order Value for COD ({formData.currencySymbol})
                      </label>
                      <div className="relative max-w-sm">
                        <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground font-bold">
                          {formData.currencySymbol}
                        </span>
                        <input
                          type="number"
                          min={0}
                          step={500}
                          value={formData.codMaxLimit}
                          onChange={(e) => handleChange('codMaxLimit', Number(e.target.value) || 0)}
                          className="w-full pl-8 pr-4 py-2.5 text-sm bg-card border rounded-xl font-mono font-bold focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary"
                        />
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        Applies to the final payable order total (after discounts, shipping charges, and taxes). Orders above ₹{formData.codMaxLimit.toLocaleString('en-IN')} cannot use COD and must pay online. Setting 0 disallows COD on all orders above ₹0.
                      </p>
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card className="rounded-2xl border shadow-xs">
                <CardHeader className="pb-4">
                  <div className="flex items-center gap-2.5">
                    <div className="p-2 rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400">
                      <Percent size={18} />
                    </div>
                    <div>
                      <CardTitle className="text-base font-bold">Tax & GST Configuration</CardTitle>
                      <CardDescription className="text-xs">
                        Configure regional taxation calculations on orders.
                      </CardDescription>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-foreground">Standard Tax / GST Rate (%)</label>
                      <div className="relative">
                        <input
                          type="number"
                          min={0}
                          max={50}
                          step={1}
                          value={formData.taxRatePercent}
                          onChange={(e) => handleChange('taxRatePercent', Number(e.target.value) || 0)}
                          className="w-full px-3.5 py-2.5 text-sm bg-card border rounded-xl font-mono font-bold focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary"
                        />
                        <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-muted-foreground font-bold text-xs">
                          %
                        </span>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-foreground">Tax Display Policy</label>
                      <div className="flex items-center justify-between p-2.5 rounded-xl border bg-card/60">
                        <span className="text-xs text-foreground font-medium">Prices are Inclusive of Tax</span>
                        <input
                          type="checkbox"
                          checked={formData.isTaxInclusive}
                          onChange={(e) => handleChange('isTaxInclusive', e.target.checked)}
                          className="w-4 h-4 text-primary rounded border-gray-300 focus:ring-primary"
                        />
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        {formData.isTaxInclusive
                          ? `Product prices already include ${formData.taxRatePercent}% GST. Checkout displays the included GST component without adding extra tax.`
                          : `${formData.taxRatePercent}% GST is added on top of the discounted merchandise subtotal at checkout.`}
                      </p>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>
          )}

          {/* TAB 4: Returns Policy & RMA */}
          {activeTab === 'returns' && (
            <div className="space-y-6 animate-in fade-in-50 duration-200">
              <Card className="rounded-2xl border shadow-xs">
                <CardHeader className="pb-4">
                  <div className="flex items-center gap-2.5">
                    <div className="p-2 rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400">
                      <RotateCcw size={18} />
                    </div>
                    <div>
                      <CardTitle className="text-base font-bold">Customer Return Window & Eligibility</CardTitle>
                      <CardDescription className="text-xs">
                        Configure return request deadlines and mandatory photographic verification.
                      </CardDescription>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-5">
                  <div className="flex items-center justify-between p-4 rounded-xl border bg-card/60">
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-sm text-foreground">Accept Customer Return Requests</span>
                        {formData.returnsEnabled ? (
                          <Badge className="bg-emerald-500/10 text-emerald-600 border-emerald-500/20 text-[10px]">
                            ACTIVE
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="text-rose-600 border-rose-200 text-[10px]">
                            SUSPENDED
                          </Badge>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        Allow customers to submit return requests for delivered items in their order history.
                      </p>
                    </div>

                    <label className="relative inline-flex items-center cursor-pointer">
                      <input
                        type="checkbox"
                        checked={formData.returnsEnabled}
                        onChange={(e) => handleChange('returnsEnabled', e.target.checked)}
                        className="sr-only peer"
                      />
                      <div className="w-11 h-6 bg-muted peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-emerald-600"></div>
                    </label>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-foreground">Return Window (Days from Delivery)</label>
                      <input
                        type="number"
                        min={1}
                        max={90}
                        value={formData.returnWindowDays}
                        onChange={(e) => handleChange('returnWindowDays', Number(e.target.value) || 7)}
                        className="w-full px-3.5 py-2.5 text-sm bg-card border rounded-xl font-mono font-bold focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary"
                      />
                      {/* Presets */}
                      <div className="flex items-center gap-1.5 pt-1">
                        <span className="text-[10px] text-muted-foreground font-semibold">Presets:</span>
                        {[7, 10, 14, 30].map((days) => (
                          <button
                            key={days}
                            type="button"
                            onClick={() => handleChange('returnWindowDays', days)}
                            className={`text-[10px] px-2 py-0.5 rounded-md font-mono transition-colors ${
                              formData.returnWindowDays === days
                                ? 'bg-primary text-primary-foreground font-bold'
                                : 'bg-muted hover:bg-muted/80 text-foreground'
                            }`}
                          >
                            {days} Days
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-foreground flex items-center gap-1.5">
                        <Camera size={13} className="text-muted-foreground" />
                        <span>Minimum Required Photos</span>
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={10}
                        value={formData.minEvidencePhotos}
                        onChange={(e) => handleChange('minEvidencePhotos', Number(e.target.value) || 3)}
                        className="w-full px-3.5 py-2.5 text-sm bg-card border rounded-xl font-mono font-bold focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary"
                      />
                      <p className="text-[11px] text-muted-foreground">
                        Customer must attach this many photos (e.g. front, back, tag/defect) to submit.
                      </p>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-foreground">Customer Return Terms Notice</label>
                    <textarea
                      rows={2}
                      value={formData.returnPolicyNotice}
                      onChange={(e) => handleChange('returnPolicyNotice', e.target.value)}
                      placeholder="e.g. Hassle-free 7-day returns on unworn items with original tags."
                      className="w-full px-3.5 py-2.5 text-sm bg-card border rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary resize-none"
                    />
                    <p className="text-[11px] text-muted-foreground">
                      Displayed on customer product pages and inside the return modal.
                    </p>
                  </div>
                </CardContent>
              </Card>

              {/* Return Pickup Warehouse Configuration */}
              <Card className="rounded-2xl border shadow-xs">
                <CardHeader className="pb-4">
                  <div className="flex items-center gap-2.5">
                    <div className="p-2 rounded-xl bg-blue-500/10 text-blue-600 dark:text-blue-400">
                      <MapPin size={18} />
                    </div>
                    <div>
                      <CardTitle className="text-base font-bold">Return Pickup Destination</CardTitle>
                      <CardDescription className="text-xs">
                        Choose where approved Shiprocket reverse-pickup returns are delivered back.
                      </CardDescription>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <label className="flex items-center justify-between p-4 rounded-xl border bg-card/60 cursor-pointer">
                    <div className="space-y-0.5 pr-4">
                      <span className="font-bold text-sm text-foreground block">
                        Use primary dispatch warehouse address
                      </span>
                      <span className="text-xs text-muted-foreground">
                        Recommended when returns are inspected at your main dispatch warehouse. Uncheck to specify a separate return-processing facility.
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={formData.returnUsePrimaryWarehouse !== false}
                      onChange={(e) => handleChange('returnUsePrimaryWarehouse', e.target.checked)}
                      className="w-4 h-4 text-primary rounded border-gray-300 focus:ring-primary shrink-0"
                    />
                  </label>

                  {formData.returnUsePrimaryWarehouse === false && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 p-4 rounded-xl border bg-muted/20">
                      <div className="space-y-1 md:col-span-2">
                        <label className="text-xs font-semibold text-foreground">Return Facility / Company Name *</label>
                        <input
                          type="text"
                          value={formData.returnPickupAddress?.companyName || ''}
                          onChange={(e) =>
                            handleChange('returnPickupAddress', {
                              companyName: e.target.value,
                              contactPerson: formData.returnPickupAddress?.contactPerson || '',
                              contactPhone: formData.returnPickupAddress?.contactPhone || '',
                              addressLine1: formData.returnPickupAddress?.addressLine1 || '',
                              addressLine2: formData.returnPickupAddress?.addressLine2 || '',
                              city: formData.returnPickupAddress?.city || '',
                              district: formData.returnPickupAddress?.district || '',
                              state: formData.returnPickupAddress?.state || '',
                              postalCode: formData.returnPickupAddress?.postalCode || '',
                              country: formData.returnPickupAddress?.country || 'India',
                            })
                          }
                          placeholder="e.g. YOX Returns Inspection Center"
                          className="w-full px-3 py-2 text-sm bg-card border rounded-xl"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-xs font-semibold text-foreground">Contact Person *</label>
                        <input
                          type="text"
                          value={formData.returnPickupAddress?.contactPerson || ''}
                          onChange={(e) =>
                            handleChange('returnPickupAddress', {
                              companyName: formData.returnPickupAddress?.companyName || '',
                              contactPerson: e.target.value,
                              contactPhone: formData.returnPickupAddress?.contactPhone || '',
                              addressLine1: formData.returnPickupAddress?.addressLine1 || '',
                              addressLine2: formData.returnPickupAddress?.addressLine2 || '',
                              city: formData.returnPickupAddress?.city || '',
                              district: formData.returnPickupAddress?.district || '',
                              state: formData.returnPickupAddress?.state || '',
                              postalCode: formData.returnPickupAddress?.postalCode || '',
                              country: formData.returnPickupAddress?.country || 'India',
                            })
                          }
                          className="w-full px-3 py-2 text-sm bg-card border rounded-xl"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-xs font-semibold text-foreground">Contact Phone *</label>
                        <input
                          type="text"
                          value={formData.returnPickupAddress?.contactPhone || ''}
                          onChange={(e) =>
                            handleChange('returnPickupAddress', {
                              companyName: formData.returnPickupAddress?.companyName || '',
                              contactPerson: formData.returnPickupAddress?.contactPerson || '',
                              contactPhone: e.target.value,
                              addressLine1: formData.returnPickupAddress?.addressLine1 || '',
                              addressLine2: formData.returnPickupAddress?.addressLine2 || '',
                              city: formData.returnPickupAddress?.city || '',
                              district: formData.returnPickupAddress?.district || '',
                              state: formData.returnPickupAddress?.state || '',
                              postalCode: formData.returnPickupAddress?.postalCode || '',
                              country: formData.returnPickupAddress?.country || 'India',
                            })
                          }
                          className="w-full px-3 py-2 text-sm bg-card border rounded-xl font-mono"
                        />
                      </div>
                      <div className="space-y-1 md:col-span-2">
                        <label className="text-xs font-semibold text-foreground">Address Line 1 *</label>
                        <input
                          type="text"
                          value={formData.returnPickupAddress?.addressLine1 || ''}
                          onChange={(e) =>
                            handleChange('returnPickupAddress', {
                              companyName: formData.returnPickupAddress?.companyName || '',
                              contactPerson: formData.returnPickupAddress?.contactPerson || '',
                              contactPhone: formData.returnPickupAddress?.contactPhone || '',
                              addressLine1: e.target.value,
                              addressLine2: formData.returnPickupAddress?.addressLine2 || '',
                              city: formData.returnPickupAddress?.city || '',
                              district: formData.returnPickupAddress?.district || '',
                              state: formData.returnPickupAddress?.state || '',
                              postalCode: formData.returnPickupAddress?.postalCode || '',
                              country: formData.returnPickupAddress?.country || 'India',
                            })
                          }
                          className="w-full px-3 py-2 text-sm bg-card border rounded-xl"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-xs font-semibold text-foreground">City *</label>
                        <input
                          type="text"
                          value={formData.returnPickupAddress?.city || ''}
                          onChange={(e) =>
                            handleChange('returnPickupAddress', {
                              companyName: formData.returnPickupAddress?.companyName || '',
                              contactPerson: formData.returnPickupAddress?.contactPerson || '',
                              contactPhone: formData.returnPickupAddress?.contactPhone || '',
                              addressLine1: formData.returnPickupAddress?.addressLine1 || '',
                              addressLine2: formData.returnPickupAddress?.addressLine2 || '',
                              city: e.target.value,
                              district: formData.returnPickupAddress?.district || '',
                              state: formData.returnPickupAddress?.state || '',
                              postalCode: formData.returnPickupAddress?.postalCode || '',
                              country: formData.returnPickupAddress?.country || 'India',
                            })
                          }
                          className="w-full px-3 py-2 text-sm bg-card border rounded-xl"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-xs font-semibold text-foreground">State *</label>
                        <input
                          type="text"
                          value={formData.returnPickupAddress?.state || ''}
                          onChange={(e) =>
                            handleChange('returnPickupAddress', {
                              companyName: formData.returnPickupAddress?.companyName || '',
                              contactPerson: formData.returnPickupAddress?.contactPerson || '',
                              contactPhone: formData.returnPickupAddress?.contactPhone || '',
                              addressLine1: formData.returnPickupAddress?.addressLine1 || '',
                              addressLine2: formData.returnPickupAddress?.addressLine2 || '',
                              city: formData.returnPickupAddress?.city || '',
                              district: formData.returnPickupAddress?.district || '',
                              state: e.target.value,
                              postalCode: formData.returnPickupAddress?.postalCode || '',
                              country: formData.returnPickupAddress?.country || 'India',
                            })
                          }
                          className="w-full px-3 py-2 text-sm bg-card border rounded-xl"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-xs font-semibold text-foreground">PIN Code *</label>
                        <input
                          type="text"
                          value={formData.returnPickupAddress?.postalCode || ''}
                          onChange={(e) =>
                            handleChange('returnPickupAddress', {
                              companyName: formData.returnPickupAddress?.companyName || '',
                              contactPerson: formData.returnPickupAddress?.contactPerson || '',
                              contactPhone: formData.returnPickupAddress?.contactPhone || '',
                              addressLine1: formData.returnPickupAddress?.addressLine1 || '',
                              addressLine2: formData.returnPickupAddress?.addressLine2 || '',
                              city: formData.returnPickupAddress?.city || '',
                              district: formData.returnPickupAddress?.district || '',
                              state: formData.returnPickupAddress?.state || '',
                              postalCode: e.target.value,
                              country: formData.returnPickupAddress?.country || 'India',
                            })
                          }
                          className="w-full px-3 py-2 text-sm bg-card border rounded-xl font-mono"
                        />
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          )}

          {/* TAB 5: Announcement Bar & Maintenance */}
          {activeTab === 'announcement' && (
            <div className="space-y-6 animate-in fade-in-50 duration-200">
              <Card className="rounded-2xl border shadow-xs">
                <CardHeader className="pb-4">
                  <div className="flex items-center gap-2.5">
                    <div className="p-2 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400">
                      <Megaphone size={18} />
                    </div>
                    <div>
                      <CardTitle className="text-base font-bold">Top Announcement Banner</CardTitle>
                      <CardDescription className="text-xs">
                        Broadcast flash sales, announcements, and notices at the very top of every store page.
                      </CardDescription>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-5">
                  <div className="flex items-center justify-between p-4 rounded-xl border bg-card/60">
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-sm text-foreground">Show Announcement Bar</span>
                        {formData.announcementEnabled ? (
                          <Badge className="bg-emerald-500/10 text-emerald-600 border-emerald-500/20 text-[10px]">
                            ACTIVE ON STORE
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="text-muted-foreground text-[10px]">
                            HIDDEN
                          </Badge>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        Toggle the global announcement strip on or off.
                      </p>
                    </div>

                    <label className="relative inline-flex items-center cursor-pointer">
                      <input
                        type="checkbox"
                        checked={formData.announcementEnabled}
                        onChange={(e) => handleChange('announcementEnabled', e.target.checked)}
                        className="sr-only peer"
                      />
                      <div className="w-11 h-6 bg-muted peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-emerald-600"></div>
                    </label>
                  </div>

                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <label className="text-xs font-bold text-foreground">Announcement messages</label>
                        <p className="text-[11px] text-muted-foreground mt-0.5">
                          More than one message slides across the top bar every 4 seconds.
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={messageRows.length >= 8}
                        onClick={() => setMessageRows([...messageRows, { text: '', link: '' }])}
                        className="text-[11px] font-semibold px-3 py-2 border rounded-xl hover:bg-muted/60 cursor-pointer disabled:opacity-50"
                      >
                        Add message
                      </button>
                    </div>

                    {messageRows.map((row, index) => {
                      const knownLinks = ['/', '/shop', '/offers', '/shop?tag=NEW'];
                      const offerLink = activeOffers.some((offer) => `/offers/${offer.id}` === row.link);
                      const selectValue = !row.link ? 'none' : knownLinks.includes(row.link) || offerLink ? row.link : 'custom';
                      return (
                        <div key={index} className="space-y-2 rounded-xl border p-3">
                          <div className="flex items-center justify-between">
                            <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Message {index + 1}</span>
                            {messageRows.length > 1 && (
                              <button
                                type="button"
                                onClick={() => setMessageRows(messageRows.filter((_, itemIndex) => itemIndex !== index))}
                                className="text-[11px] font-semibold text-destructive hover:underline cursor-pointer"
                              >
                                Remove
                              </button>
                            )}
                          </div>
                          <input
                            type="text"
                            value={row.text}
                            onChange={(e) => {
                              const next = messageRows.map((item, itemIndex) => itemIndex === index ? { ...item, text: e.target.value } : item);
                              setMessageRows(next);
                            }}
                            placeholder="e.g. Festive Sale: Extra 10% Off with Code YOX10"
                            className="w-full px-3.5 py-2.5 text-sm bg-card border rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary font-medium"
                          />
                          <select
                            value={selectValue}
                            onChange={(e) => {
                              const value = e.target.value;
                              const link = value === 'none' || value === 'custom' ? (value === 'custom' ? row.link : '') : value;
                              const next = messageRows.map((item, itemIndex) => itemIndex === index ? { ...item, link } : item);
                              setMessageRows(next);
                            }}
                            className="w-full px-3.5 py-2.5 text-sm bg-card border rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary font-medium"
                          >
                            <optgroup label="Standard Store Pages">
                              <option value="/">Homepage</option>
                              <option value="/shop">Shop — All Products</option>
                              <option value="/offers">Offers & Deals</option>
                              <option value="/shop?tag=NEW">New Arrivals</option>
                            </optgroup>
                            {activeOffers.length > 0 && (
                              <optgroup label="Active Campaigns & Offers">
                                {activeOffers.map((offer) => (
                                  <option key={offer.id} value={`/offers/${offer.id}`}>
                                    Offer: {offer.title}
                                  </option>
                                ))}
                              </optgroup>
                            )}
                            <optgroup label="Other Actions">
                              <option value="custom">Custom URL</option>
                              <option value="none">No link</option>
                            </optgroup>
                          </select>
                          {selectValue === 'custom' && (
                            <input
                              type="text"
                              value={row.link}
                              onChange={(e) => {
                                const next = messageRows.map((item, itemIndex) => itemIndex === index ? { ...item, link: e.target.value } : item);
                                setMessageRows(next);
                              }}
                              placeholder="/shop?category=shirts or https://..."
                              className="w-full px-3.5 py-2 text-xs bg-card border rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary font-mono"
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>

                  <div className="space-y-3 pt-1">
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-bold text-foreground">Theme Background Color</label>
                        <span className="font-mono text-[11px] text-muted-foreground bg-muted/60 px-2 py-0.5 rounded">
                          {resolveTopBarColor(formData.announcementBgColor)}
                        </span>
                      </div>

                      {/* Swatch Selector */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        {TOPBAR_COLOR_OPTIONS.map((c) => {
                          const isSelected = resolveTopBarColor(formData.announcementBgColor).toLowerCase() === c.hex.toLowerCase();
                          return (
                            <button
                              key={c.hex}
                              type="button"
                              onClick={() => handleChange('announcementBgColor', c.hex)}
                              className={`flex items-center gap-2 p-2 rounded-xl border text-xs font-medium transition-all text-left cursor-pointer ${
                                isSelected
                                  ? 'border-primary ring-2 ring-primary/20 bg-primary/5 font-bold shadow-2xs'
                                  : 'border-border/70 hover:border-foreground/30 hover:bg-muted/40'
                              }`}
                            >
                              <span
                                className="w-4 h-4 rounded-full shrink-0 border border-white/20 shadow-xs"
                                style={{ backgroundColor: c.hex }}
                              />
                              <span className="truncate text-[11px]">{c.label.split('(')[0].trim()}</span>
                            </button>
                          );
                        })}
                      </div>

                      {/* Custom Color Input */}
                      <div className="flex items-center gap-2.5 pt-1">
                        <div className="relative flex items-center">
                          <input
                            type="color"
                            value={resolveTopBarColor(formData.announcementBgColor).startsWith('#') ? resolveTopBarColor(formData.announcementBgColor) : '#000000'}
                            onChange={(e) => handleChange('announcementBgColor', e.target.value)}
                            className="w-9 h-9 p-0.5 rounded-lg border border-border cursor-pointer bg-card"
                            title="Choose custom color"
                          />
                        </div>
                        <div className="flex-1 relative">
                          <input
                            type="text"
                            value={formData.announcementBgColor}
                            onChange={(e) => handleChange('announcementBgColor', e.target.value)}
                            placeholder="#1A2E4C or color name"
                            className="w-full px-3 py-2 text-xs font-mono bg-card border rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => handleChange('announcementBgColor', '#000000')}
                          className="text-[11px] font-semibold text-muted-foreground hover:text-foreground px-2.5 py-2 border rounded-xl hover:bg-muted/60 cursor-pointer"
                        >
                          Default
                        </button>
                      </div>
                    </div>
                </CardContent>
              </Card>

              {/* Maintenance Mode Emergency Card */}
              <Card className="rounded-2xl border border-amber-500/30 bg-amber-500/5 shadow-xs">
                <CardHeader className="pb-4">
                  <div className="flex items-center gap-2.5">
                    <div className="p-2 rounded-xl bg-amber-500/20 text-amber-700 dark:text-amber-400">
                      <AlertTriangle size={18} />
                    </div>
                    <div>
                      <CardTitle className="text-base font-bold text-amber-900 dark:text-amber-200">
                        Maintenance Mode & Store Pause
                      </CardTitle>
                      <CardDescription className="text-xs text-amber-700/80 dark:text-amber-300/80">
                        Displays an emergency alert banner across the storefront during system upgrades.
                      </CardDescription>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="flex items-center justify-between p-3.5 rounded-xl bg-card border">
                    <div>
                      <span className="font-bold text-sm text-foreground">Activate Maintenance Mode</span>
                      <p className="text-xs text-muted-foreground">
                        Show maintenance banner advising customers of ongoing service upgrades.
                      </p>
                    </div>
                    <label className="relative inline-flex items-center cursor-pointer">
                      <input
                        type="checkbox"
                        checked={formData.maintenanceMode}
                        onChange={(e) => handleChange('maintenanceMode', e.target.checked)}
                        className="sr-only peer"
                      />
                      <div className="w-11 h-6 bg-muted peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-amber-600"></div>
                    </label>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-foreground">Maintenance Notice Message</label>
                    <input
                      type="text"
                      value={formData.maintenanceNotice}
                      onChange={(e) => handleChange('maintenanceNotice', e.target.value)}
                      placeholder="e.g. Store maintenance in progress. We will be back online shortly."
                      className="w-full px-3.5 py-2.5 text-sm bg-card border rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary"
                    />
                  </div>
                </CardContent>
              </Card>
            </div>
          )}

          {/* TAB 6: Admin Security & Password Management */}
          {activeTab === 'security' && (
            <div className="space-y-6 animate-in fade-in-50 duration-200">
              {/* Account Security Header Card */}
              <Card className="rounded-2xl border shadow-xs">
                <CardHeader className="pb-4">
                  <div className="flex items-center gap-2.5">
                    <div className="p-2 rounded-xl bg-primary/10 text-primary">
                      <ShieldCheck size={18} />
                    </div>
                    <div>
                      <CardTitle className="text-base font-bold">Admin Account & Security</CardTitle>
                      <CardDescription className="text-xs">
                        Manage your administrator credentials, password security, and active session protection.
                      </CardDescription>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-6">
                  {/* Current Admin Account Snapshot */}
                  {user && (
                    <div className="p-4 rounded-xl border bg-muted/20 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                      <div className="flex items-center gap-3">
                        <div className="h-11 w-11 rounded-2xl bg-primary/10 text-primary flex items-center justify-center font-bold text-base uppercase border border-primary/20 shrink-0">
                          {user.fullName ? user.fullName.charAt(0) : user.email?.charAt(0) || 'A'}
                        </div>
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-sm text-foreground">{user.fullName || 'Admin User'}</span>
                            <Badge variant="outline" className="bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20 text-[10px] font-bold">
                              ACTIVE
                            </Badge>
                          </div>
                          <p className="text-xs text-muted-foreground">{user.email}</p>
                        </div>
                      </div>

                      <div className="flex items-center gap-3 text-xs">
                        <div className="text-left sm:text-right">
                          <span className="text-[10px] uppercase font-bold text-muted-foreground block tracking-wider">Access Role</span>
                          <span className="font-bold text-foreground capitalize">{user.role ? user.role.toLowerCase() : 'Administrator'}</span>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Admin Work Email & Recovery Phone */}
                  <div className="border-t pt-5 space-y-3">
                    <div>
                      <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
                        <ShieldCheck size={16} className="text-primary" />
                        <span>Work Email & Recovery Phone</span>
                      </h3>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        Manage your official admin work email and OTP-verified recovery phone number.
                      </p>
                    </div>

                    <AdminCredentialsCard />
                  </div>

                  {/* Change Password Inline Form */}
                  <div className="border-t pt-5">
                    <div className="mb-4">
                      <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
                        <Key size={16} className="text-primary" />
                        <span>Update Security Password</span>
                      </h3>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        Choose a strong, unique password to safeguard your store data and management permissions.
                      </p>
                    </div>

                    <div className="p-4 sm:p-5 rounded-2xl border bg-card">
                      <AdminChangePasswordCard />
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* Security Recommendations Card */}
              <Card className="rounded-2xl border shadow-xs bg-muted/10">
                <CardContent className="p-5">
                  <div className="flex items-start gap-3">
                    <div className="p-2 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5">
                      <AlertTriangle size={16} />
                    </div>
                    <div className="text-xs space-y-1">
                      <span className="font-bold text-foreground block">Admin Security Guidelines</span>
                      <p className="text-muted-foreground leading-relaxed">
                        To maintain compliance and protect your store data, never share your administrator password with third parties. We recommend updating your credentials every 90 days and generating passwords with a mix of symbols, digits, and mixed-case letters.
                      </p>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>
          )}

          {/* Compact Sticky Save Bar (only prominent when dirty; never overlaps Live Preview or nav) */}
          {activeTab !== 'security' && (
            <div
              className={`sticky bottom-4 z-20 rounded-xl border px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 transition-all ${
                isDirty
                  ? 'bg-card/95 backdrop-blur-md border-amber-500/40 shadow-lg'
                  : 'bg-muted/40 border-border/70 shadow-2xs'
              }`}
            >
              <div className="flex items-center gap-2 text-xs">
                {saveState === 'saving' ? (
                  <>
                    <Loader2 size={14} className="animate-spin text-primary" />
                    <span className="font-semibold text-foreground">Saving changes...</span>
                  </>
                ) : isDirty ? (
                  <>
                    <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
                    <span className="font-semibold text-foreground">Unsaved changes</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={14} className="text-emerald-500" />
                    <span className="text-muted-foreground font-medium">All changes saved</span>
                  </>
                )}
              </div>

              <div className="flex items-center gap-2">
                {isDirty && (
                  <button
                    type="button"
                    onClick={handleDiscard}
                    disabled={saveState === 'saving'}
                    className="px-3 py-1.5 text-xs font-semibold text-rose-600 hover:text-rose-700 border border-rose-200 dark:border-rose-900 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    Discard
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => handleSave()}
                  disabled={saveState === 'saving' || (!isDirty && saveState !== 'saved')}
                  className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-bold transition-all ${
                    saveState === 'saved'
                      ? 'bg-emerald-600 text-white'
                      : isDirty
                      ? 'bg-primary text-primary-foreground hover:bg-primary/90 cursor-pointer'
                      : 'bg-muted text-muted-foreground cursor-not-allowed opacity-60'
                  }`}
                >
                  {saveState === 'saving' ? (
                    <>
                      <Loader2 size={13} className="animate-spin" />
                      <span>Saving...</span>
                    </>
                  ) : saveState === 'saved' ? (
                    <>
                      <Check size={13} />
                      <span>Saved</span>
                    </>
                  ) : (
                    <>
                      <Save size={13} />
                      <span>Save Changes</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          )}
        </div>


        {/* Right Column: Interactive Live Storefront Preview or Security Center */}
        <div className="lg:col-span-4 space-y-6 lg:sticky lg:top-20">
          {activeTab === 'security' ? (
            <Card className="rounded-2xl border shadow-md bg-card overflow-hidden">
              <div className="p-4 border-b bg-muted/40 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Shield size={16} className="text-primary" />
                  <span className="font-bold text-sm tracking-tight text-foreground">Security Center</span>
                </div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded-md">
                  Active
                </span>
              </div>

              <CardContent className="p-5 space-y-5">
                <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-xs text-emerald-700 dark:text-emerald-400 flex items-start gap-2.5">
                  <ShieldCheck size={18} className="shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
                  <div>
                    <span className="font-bold block">Hardened Admin Session</span>
                    <p className="text-[11px] mt-0.5 text-muted-foreground">
                      Session protected by secure HttpOnly JWT cookies and rate-limited authentication endpoints.
                    </p>
                  </div>
                </div>

                <div className="space-y-2.5 text-xs">
                  <span className="font-bold text-foreground block text-[11px] uppercase tracking-wider text-muted-foreground">
                    Credential Standards
                  </span>
                  <ul className="space-y-2 text-muted-foreground text-[11px]">
                    <li className="flex items-center gap-2">
                      <Check size={13} className="text-emerald-500 shrink-0" />
                      <span>Minimum 8 characters (12+ recommended)</span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Check size={13} className="text-emerald-500 shrink-0" />
                      <span>Uppercase & lowercase Latin letters</span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Check size={13} className="text-emerald-500 shrink-0" />
                      <span>At least one decimal digit (0-9)</span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Check size={13} className="text-emerald-500 shrink-0" />
                      <span>At least one special character (!@#$%^&*)</span>
                    </li>
                  </ul>
                </div>

                <div className="p-3.5 rounded-xl border bg-muted/20 text-xs space-y-2">
                  <span className="font-bold text-foreground block text-[11px]">Compliance & Audit Logging</span>
                  <p className="text-[11px] text-muted-foreground leading-relaxed">
                    All password change actions are securely audited. Each event logs the administrator ID and timestamp.
                  </p>
                  <Link
                    href="/admin/audit-logs"
                    className="text-[11px] font-bold text-primary hover:underline inline-flex items-center gap-1 pt-1"
                  >
                    <span>View audit logs</span>
                    <ArrowRight size={11} />
                  </Link>
                </div>
              </CardContent>
            </Card>
          ) : (
            <Card className="rounded-2xl border shadow-md bg-card overflow-hidden">
              <div className="p-4 border-b bg-muted/40 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Eye size={16} className="text-primary" />
                  <span className="font-bold text-sm tracking-tight text-foreground">Live Storefront Preview</span>
                </div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground bg-card border px-2 py-0.5 rounded-md">
                  Simulated View
                </span>
              </div>

              <CardContent className="p-5 space-y-6">
                {/* Preview 1: Top Announcement Bar */}
                <div className="space-y-2">
                  <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider block">
                    1. Top Announcement Header
                  </span>

                <div 
                  className="w-full text-white rounded-xl p-3 text-xs shadow-xs space-y-1 transition-colors duration-300 border border-white/10"
                  style={{ backgroundColor: resolveTopBarColor(formData.announcementBgColor) }}
                >
                  {formData.maintenanceMode && (
                    <div className="bg-amber-500 text-amber-950 px-2 py-1 rounded text-[10px] font-bold flex items-center gap-1.5 mb-1.5">
                      <AlertTriangle size={12} className="shrink-0" />
                      <span className="truncate">{formData.maintenanceNotice}</span>
                    </div>
                  )}
                  <div className="flex items-center justify-between text-[11px] gap-2">
                    <div className="flex items-center gap-1 text-emerald-400 font-semibold truncate shrink-0">
                      <Truck size={12} className="shrink-0" />
                      <span>
                        {activeShippingMode === 'FREE_ABOVE_THRESHOLD' && formData.freeShippingThreshold > 0 && formData.standardShippingFee > 0
                          ? `Free Over ${formData.currencySymbol || '₹'}${formData.freeShippingThreshold}`
                          : activeShippingMode === 'FLAT_FEE' && formData.standardShippingFee > 0
                            ? `Flat ${formData.currencySymbol || '₹'}${formData.standardShippingFee} Delivery`
                            : 'Free Shipping Nationwide'}
                      </span>
                    </div>
                    <span className="text-amber-300 font-bold truncate text-[11px]">
                      {formData.announcementEnabled
                        ? (savedMessages[previewSlide]?.text || savedMessages[0]?.text || formData.tagline)
                        : formData.tagline}
                    </span>
                    {formData.supportPhone && (
                      <span className="text-white/80 font-medium truncate text-[10px] shrink-0">
                        Need help? {formData.supportPhone}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Preview 2: Cart Summary Free Shipping Indicator */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
                    2. Cart Free Shipping Indicator
                  </span>
                  <span className="text-[10px] text-muted-foreground">Sample Bag: ₹{previewSampleSubtotal}</span>
                </div>
                <div className="border rounded-xl p-3.5 bg-card space-y-2.5">
                  <div className="flex items-center justify-between text-xs font-bold">
                    <div className="flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400">
                      <Truck size={14} />
                      {previewFreeRemaining === 0 ? (
                        <span>You qualify for FREE Delivery!</span>
                      ) : (
                        <span>Add ₹{previewFreeRemaining} more for FREE Delivery</span>
                      )}
                    </div>
                    <span className="text-[11px] text-muted-foreground font-mono">{previewProgress}%</span>
                  </div>
                  <div className="w-full bg-muted h-2 rounded-full overflow-hidden">
                    <div
                      className="bg-emerald-500 h-full transition-all duration-300"
                      style={{ width: `${previewProgress}%` }}
                    />
                  </div>
                  <div className="flex justify-between text-[11px] text-muted-foreground pt-1 border-t">
                    <span>Estimated Shipping Fee:</span>
                    <span className="font-bold text-foreground">
                      {previewShippingFee === 0 ? 'FREE' : `₹${previewShippingFee}`}
                    </span>
                  </div>
                </div>
              </div>

              {/* Preview 3: Footer Policy Badges */}
              <div className="space-y-2">
                <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider block">
                  3. Footer Policy Badges
                </span>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="p-2.5 rounded-xl border bg-muted/20 flex items-center gap-2">
                    <Truck size={16} className="text-primary shrink-0" />
                    <div className="truncate">
                      <span className="font-bold block text-[11px]">Free Shipping</span>
                      <span className="text-[10px] text-muted-foreground">Above ₹{formData.freeShippingThreshold}</span>
                    </div>
                  </div>

                  <div className="p-2.5 rounded-xl border bg-muted/20 flex items-center gap-2">
                    <RotateCcw size={16} className="text-primary shrink-0" />
                    <div className="truncate">
                      <span className="font-bold block text-[11px]">{formData.returnWindowDays}-Day Returns</span>
                      <span className="text-[10px] text-muted-foreground">Hassle-Free Policy</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Summary Stats Overview */}
              <div className="pt-3 border-t space-y-2 text-xs text-muted-foreground">
                <div className="flex justify-between">
                  <span>Store Currency:</span>
                  <span className="font-bold text-foreground">{formData.currency} ({formData.currencySymbol})</span>
                </div>
                <div className="flex justify-between">
                  <span>Cash on Delivery:</span>
                  <span className="font-bold text-foreground">
                    {formData.codEnabled ? `Enabled (up to ₹${formData.codMaxLimit})` : 'Disabled'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Standard Tax / GST:</span>
                  <span className="font-bold text-foreground">
                    {formData.taxRatePercent}% ({formData.isTaxInclusive ? 'Inclusive' : 'Added at checkout'})
                  </span>
                </div>
              </div>
            </CardContent>
          </Card>
          )}
        </div>
      </div>


    </div>
  );
}
