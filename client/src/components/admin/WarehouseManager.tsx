'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
  Warehouse as WarehouseIcon,
  Plus,
  Pencil,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Clock,
  ShieldAlert,
  RefreshCw,
  MapPin,
  Phone,
  User,
  Building2,
  Star,
  Power,
  X,
  Loader2,
  Tag,
} from 'lucide-react';
import { toast } from 'sonner';
import { useUnsavedChanges } from '@/components/admin/unsaved-changes';
import {
  settingsApi,
  Warehouse,
  WarehouseInput,
  WarehouseVerificationStatus,
} from '@/api/admin/settings';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';

interface WarehouseManagerProps {
  onWarehouseMutated?: () => void;
}

const EMPTY_FORM: WarehouseInput = {
  displayName: '',
  pickupNickname: '',
  companyName: '',
  contactPerson: '',
  contactPhone: '',
  addressLine1: '',
  addressLine2: '',
  city: '',
  district: '',
  state: '',
  postalCode: '',
  country: 'India',
  isPrimary: false,
  isActive: true,
};

function getVerificationBadge(status: WarehouseVerificationStatus, isVerifying: boolean) {
  if (isVerifying || status === 'VERIFICATION_IN_PROGRESS') {
    return {
      label: 'Verification in Progress',
      icon: Loader2,
      spin: true,
      className: 'bg-sky-500/10 text-sky-700 dark:text-sky-400 border-sky-500/30',
    };
  }
  switch (status) {
    case 'VERIFIED':
      return {
        label: 'Verified',
        icon: CheckCircle2,
        spin: false,
        className: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30',
      };
    case 'VERIFICATION_FAILED':
      return {
        label: 'Verification Failed',
        icon: XCircle,
        spin: false,
        className: 'bg-rose-500/10 text-rose-700 dark:text-rose-400 border-rose-500/30',
      };
    case 'CREDENTIALS_NOT_CONFIGURED':
      return {
        label: 'Credentials Not Configured',
        icon: ShieldAlert,
        spin: false,
        className: 'bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30',
      };
    case 'VERIFICATION_UNAVAILABLE':
      return {
        label: 'Verification Unavailable',
        icon: AlertTriangle,
        spin: false,
        className: 'bg-orange-500/10 text-orange-700 dark:text-orange-400 border-orange-500/30',
      };
    case 'NOT_VERIFIED':
    default:
      return {
        label: 'Not Verified',
        icon: Clock,
        spin: false,
        className: 'bg-muted text-muted-foreground border-border',
      };
  }
}

export function WarehouseManager({ onWarehouseMutated }: WarehouseManagerProps) {
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingWarehouse, setEditingWarehouse] = useState<Warehouse | null>(null);
  const [form, setForm] = useState<WarehouseInput>(EMPTY_FORM);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [savingModal, setSavingModal] = useState(false);

  // Unsaved-changes guard for the create / edit warehouse modal
  const warehouseFormGuard = useUnsavedChanges({
    label: 'this warehouse',
    active: modalOpen,
    value: form,
    resetKey: editingWarehouse?.id ?? 'new',
  });
  const closeWarehouseModal = () => warehouseFormGuard.requestClose(() => setModalOpen(false));

  const loadWarehouses = useCallback(async () => {
    try {
      setLoadError(null);
      const list = await settingsApi.getWarehouses();
      setWarehouses(list);
    } catch (err: any) {
      setLoadError(err?.response?.data?.message || 'Unable to load warehouse configurations.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadWarehouses();
  }, [loadWarehouses]);

  const openCreateModal = () => {
    setEditingWarehouse(null);
    setForm({
      ...EMPTY_FORM,
      isPrimary: warehouses.length === 0,
      isActive: true,
    });
    setErrors({});
    setModalOpen(true);
  };

  const openEditModal = (wh: Warehouse) => {
    setEditingWarehouse(wh);
    setForm({
      displayName: wh.displayName,
      pickupNickname: wh.pickupNickname,
      companyName: wh.companyName,
      contactPerson: wh.contactPerson,
      contactPhone: wh.contactPhone,
      addressLine1: wh.addressLine1,
      addressLine2: wh.addressLine2 || '',
      city: wh.city,
      district: wh.district,
      state: wh.state,
      postalCode: wh.postalCode,
      country: wh.country || 'India',
      isPrimary: wh.isPrimary,
      isActive: wh.isActive,
    });
    setErrors({});
    setModalOpen(true);
  };

  const validateForm = (): WarehouseInput | null => {
    const nextErrors: Record<string, string> = {};
    const trimmed: WarehouseInput = {
      displayName: form.displayName.trim(),
      pickupNickname: form.pickupNickname.trim(),
      companyName: form.companyName.trim(),
      contactPerson: form.contactPerson.trim(),
      contactPhone: form.contactPhone.replace(/\D/g, '').replace(/^91(?=\d{10}$)/, ''),
      addressLine1: form.addressLine1.trim(),
      addressLine2: (form.addressLine2 || '').trim(),
      city: form.city.trim(),
      district: form.district.trim(),
      state: form.state.trim(),
      postalCode: form.postalCode.trim(),
      country: (form.country || 'India').trim(),
      isPrimary: Boolean(form.isPrimary),
      isActive: form.isPrimary ? true : Boolean(form.isActive),
    };

    if (trimmed.displayName.length < 2) nextErrors.displayName = 'Display name must be at least 2 characters.';
    if (trimmed.pickupNickname.length < 2) {
      nextErrors.pickupNickname = 'Shiprocket pickup nickname is required.';
    } else if (!/^[a-zA-Z0-9._\-\s]+$/.test(trimmed.pickupNickname)) {
      nextErrors.pickupNickname = 'Only letters, numbers, spaces, dots, hyphens, and underscores are allowed.';
    }
    if (trimmed.companyName.length < 2) nextErrors.companyName = 'Company / legal name is required.';
    if (trimmed.contactPerson.length < 2) nextErrors.contactPerson = 'Contact person is required.';
    if (!/^[6-9][0-9]{9}$/.test(trimmed.contactPhone)) {
      nextErrors.contactPhone = 'Enter a valid 10-digit Indian mobile number.';
    }
    if (trimmed.addressLine1.length < 10) {
      nextErrors.addressLine1 = 'Address line 1 must be at least 10 characters.';
    }
    if (trimmed.city.length < 2) nextErrors.city = 'City is required.';
    if (trimmed.district.length < 2) nextErrors.district = 'District is required.';
    if (trimmed.state.length < 2) nextErrors.state = 'State is required.';
    if (!/^[1-9][0-9]{5}$/.test(trimmed.postalCode)) {
      nextErrors.postalCode = 'Enter a valid 6-digit Indian PIN code.';
    }
    if (trimmed.country.length < 2) nextErrors.country = 'Country is required.';

    setErrors(nextErrors);
    return Object.keys(nextErrors).length === 0 ? trimmed : null;
  };

  const handleSubmitModal = async (e: React.FormEvent) => {
    e.preventDefault();
    const valid = validateForm();
    if (!valid || savingModal) return;

    setSavingModal(true);
    try {
      if (editingWarehouse) {
        await settingsApi.updateWarehouse(editingWarehouse.id, valid);
        toast.success('Warehouse updated. Run "Verify with Shiprocket" to confirm pickup location.');
      } else {
        await settingsApi.createWarehouse(valid);
        toast.success('Warehouse saved. Run "Verify with Shiprocket" to confirm pickup location.');
      }
      setModalOpen(false);
      await loadWarehouses();
      onWarehouseMutated?.();
    } catch (err: any) {
      const msg = err?.response?.data?.message || 'Failed to save warehouse.';
      toast.error(msg);
    } finally {
      setSavingModal(false);
    }
  };

  const handleVerify = async (wh: Warehouse) => {
    if (verifyingId) return;
    setVerifyingId(wh.id);
    try {
      const updated = await settingsApi.verifyWarehouse(wh.id);
      setWarehouses((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      onWarehouseMutated?.();
      if (updated.verificationStatus === 'VERIFIED') {
        toast.success(updated.verificationMessage || 'Warehouse verified against Shiprocket.');
      } else {
        toast.warning(updated.verificationMessage || 'Warehouse could not be verified.');
      }
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Verification request failed.');
    } finally {
      setVerifyingId(null);
    }
  };

  const handleSetPrimary = async (wh: Warehouse) => {
    if (busyId) return;
    setBusyId(wh.id);
    try {
      await settingsApi.setPrimaryWarehouse(wh.id);
      toast.success(`"${wh.displayName}" set as primary pickup warehouse.`);
      await loadWarehouses();
      onWarehouseMutated?.();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to set primary warehouse.');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleActive = async (wh: Warehouse) => {
    if (busyId) return;
    setBusyId(wh.id);
    try {
      await settingsApi.setWarehouseStatus(wh.id, !wh.isActive);
      toast.success(`Warehouse ${!wh.isActive ? 'activated' : 'deactivated'}.`);
      await loadWarehouses();
      onWarehouseMutated?.();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Unable to change warehouse status.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      <Card className="rounded-2xl border shadow-xs">
        <CardHeader className="pb-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400">
                <WarehouseIcon size={18} />
              </div>
              <div>
                <CardTitle className="text-base font-bold">Warehouse &amp; Pickup Locations</CardTitle>
                <CardDescription className="text-xs">
                  Manage your dispatch warehouses and synchronize pickup locations with Shiprocket.
                </CardDescription>
              </div>
            </div>

            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-primary text-primary-foreground hover:bg-primary/90 transition-colors cursor-pointer self-start sm:self-auto"
            >
              <Plus size={14} />
              <span>Add Warehouse</span>
            </button>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          {loading ? (
            <div className="p-8 text-center text-xs text-muted-foreground flex items-center justify-center gap-2">
              <Loader2 size={15} className="animate-spin" />
              <span>Loading persisted warehouse configurations...</span>
            </div>
          ) : loadError ? (
            <div className="p-4 rounded-xl border border-rose-200 bg-rose-50/50 dark:bg-rose-950/20 text-xs text-rose-700 dark:text-rose-400 flex items-center justify-between gap-3">
              <span>{loadError}</span>
              <button
                type="button"
                onClick={loadWarehouses}
                className="px-3 py-1 rounded-lg border border-rose-300 font-semibold hover:bg-rose-100/50 cursor-pointer"
              >
                Retry
              </button>
            </div>
          ) : warehouses.length === 0 ? (
            <div className="p-4 sm:p-6 rounded-xl border border-dashed bg-muted/20 text-center space-y-3">
              <div className="mx-auto w-10 h-10 rounded-full bg-muted flex items-center justify-center text-muted-foreground">
                <WarehouseIcon size={18} />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-bold text-foreground">No pickup warehouse configured</p>
                <p className="text-xs text-muted-foreground max-w-md mx-auto">
                  Configure your verified Shiprocket pickup location so order confirmations send the exact pickup nickname.
                </p>
              </div>
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-primary text-primary-foreground hover:bg-primary/90 transition-colors cursor-pointer"
              >
                <Plus size={14} />
                <span>Configure Primary Warehouse</span>
              </button>
            </div>
          ) : (
            <div className="space-y-3.5">
              {warehouses.map((wh) => {
                const isVerifying = verifyingId === wh.id;
                const badge = getVerificationBadge(wh.verificationStatus, isVerifying);
                const BadgeIcon = badge.icon;
                const isBusy = busyId === wh.id;

                return (
                  <div
                    key={wh.id}
                    className={`rounded-2xl border p-4 sm:p-5 space-y-4 transition-colors ${
                      wh.isPrimary ? 'bg-card border-primary/25 shadow-xs' : 'bg-muted/20'
                    }`}
                  >
                    {/* Header Row */}
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="text-sm font-bold text-foreground">{wh.displayName}</h4>
                          {wh.isPrimary && (
                            <Badge className="bg-primary/10 text-primary border-primary/20 text-[10px] font-bold">
                              Primary
                            </Badge>
                          )}
                          <Badge
                            variant="outline"
                            className={`text-[10px] font-bold ${
                              wh.isActive
                                ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/20'
                                : 'bg-muted text-muted-foreground'
                            }`}
                          >
                            {wh.isActive ? 'Active' : 'Inactive'}
                          </Badge>
                          <Badge variant="outline" className={`text-[10px] font-semibold inline-flex items-center gap-1 ${badge.className}`}>
                            <BadgeIcon size={11} className={badge.spin ? 'animate-spin' : ''} />
                            <span>{badge.label}</span>
                          </Badge>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                          <span className="inline-flex items-center gap-1 font-medium text-foreground">
                            <Building2 size={12} className="text-muted-foreground" />
                            {wh.companyName}
                          </span>
                          <span className="inline-flex items-center gap-1 font-mono bg-muted px-2 py-0.5 rounded-md text-[11px] text-foreground">
                            <Tag size={11} className="text-muted-foreground" />
                            Pickup Nickname: <strong>{wh.pickupNickname}</strong>
                          </span>
                        </div>
                      </div>

                      <div className="text-[11px] text-muted-foreground sm:text-right shrink-0">
                        <span className="block font-medium">
                          {wh.lastVerifiedAt
                            ? `Last checked: ${new Date(wh.lastVerifiedAt).toLocaleString('en-IN')}`
                            : 'Never verified with Shiprocket'}
                        </span>
                      </div>
                    </div>

                    {/* Details Grid */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs bg-muted/30 rounded-xl p-3.5 border">
                      <div className="flex items-start gap-2">
                        <MapPin size={14} className="text-muted-foreground shrink-0 mt-0.5" />
                        <div className="space-y-0.5">
                          <span className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider block">
                            Dispatch Address
                          </span>
                          <p className="text-foreground leading-relaxed">
                            {wh.addressLine1}
                            {wh.addressLine2 ? `, ${wh.addressLine2}` : ''}
                            <br />
                            {wh.city}, {wh.district} District, {wh.state} — <span className="font-mono font-bold">{wh.postalCode}</span>, {wh.country}
                          </p>
                        </div>
                      </div>

                      <div className="space-y-2">
                        <div className="flex items-center gap-2">
                          <User size={14} className="text-muted-foreground shrink-0" />
                          <div>
                            <span className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider block">
                              Contact Person
                            </span>
                            <span className="font-semibold text-foreground">{wh.contactPerson}</span>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <Phone size={14} className="text-muted-foreground shrink-0" />
                          <div>
                            <span className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider block">
                              Contact Number
                            </span>
                            <span className="font-mono font-semibold text-foreground">{wh.contactPhone}</span>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Verification Status Message */}
                    {wh.verificationMessage && (
                      <div
                        className={`text-[11px] rounded-xl px-3.5 py-2.5 border ${
                          wh.verificationStatus === 'VERIFIED'
                            ? 'bg-emerald-500/5 border-emerald-500/20 text-emerald-700 dark:text-emerald-400'
                            : wh.verificationStatus === 'VERIFICATION_FAILED'
                            ? 'bg-rose-500/5 border-rose-500/20 text-rose-700 dark:text-rose-400'
                            : 'bg-muted/40 border-border text-muted-foreground'
                        }`}
                      >
                        {wh.verificationMessage}
                      </div>
                    )}

                    {/* Action Bar */}
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => openEditModal(wh)}
                        disabled={isBusy || isVerifying}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold hover:bg-muted transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <Pencil size={12} />
                        <span>Edit Warehouse</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleVerify(wh)}
                        disabled={isVerifying || isBusy}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-indigo-500/30 bg-indigo-500/10 text-indigo-700 dark:text-indigo-400 text-xs font-semibold hover:bg-indigo-500/20 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw size={12} className={isVerifying ? 'animate-spin' : ''} />
                        <span>{isVerifying ? 'Verifying...' : 'Verify with Shiprocket'}</span>
                      </button>

                      {warehouses.length > 1 && !wh.isPrimary && (
                        <button
                          type="button"
                          onClick={() => handleSetPrimary(wh)}
                          disabled={isBusy || isVerifying}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold hover:bg-muted transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <Star size={12} />
                          <span>Set as Primary</span>
                        </button>
                      )}

                      {!wh.isPrimary && (
                        <button
                          type="button"
                          onClick={() => handleToggleActive(wh)}
                          disabled={isBusy || isVerifying}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold hover:bg-muted transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <Power size={12} />
                          <span>{wh.isActive ? 'Deactivate' : 'Activate'}</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Warehouse Create/Edit Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="warehouse-modal-title"
        >
          <div className="bg-card border rounded-2xl shadow-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">
            <div className="sticky top-0 bg-card/95 backdrop-blur-xs border-b px-5 py-4 flex items-center justify-between z-10">
              <div>
                <h3 id="warehouse-modal-title" className="text-base font-bold text-foreground">
                  {editingWarehouse ? 'Edit Pickup Warehouse' : 'Add Pickup Warehouse'}
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Configure the Shiprocket pickup nickname and dispatch address used for order fulfillment.
                </p>
              </div>
              <button
                type="button"
                onClick={closeWarehouseModal}
                className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground cursor-pointer"
                aria-label="Close warehouse modal"
              >
                <X size={16} />
              </button>
            </div>

            <form data-unsaved-form={warehouseFormGuard.formId} onSubmit={handleSubmitModal} className="p-5 space-y-5">
              {/* General */}
              <div className="space-y-3">
                <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">General</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-foreground">Warehouse Display Name *</label>
                    <input
                      type="text"
                      value={form.displayName}
                      onChange={(e) => setForm({ ...form, displayName: e.target.value })}
                      placeholder="e.g. Kannur Primary Warehouse"
                      className="w-full px-3 py-2 text-sm bg-card border rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/20"
                    />
                    {errors.displayName && <p className="text-[11px] text-rose-600">{errors.displayName}</p>}
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-foreground">Shiprocket Pickup Nickname *</label>
                    <input
                      type="text"
                      value={form.pickupNickname}
                      onChange={(e) => setForm({ ...form, pickupNickname: e.target.value })}
                      placeholder="e.g. warehouse"
                      className="w-full px-3 py-2 text-sm bg-card border rounded-xl font-mono focus:outline-none focus:ring-2 focus:ring-primary/20"
                    />
                    <p className="text-[10px] text-muted-foreground">
                      Must match your exact Shiprocket pickup location nickname.
                    </p>
                    {errors.pickupNickname && <p className="text-[11px] text-rose-600">{errors.pickupNickname}</p>}
                  </div>
                </div>
              </div>

              {/* Business */}
              <div className="space-y-3 border-t pt-4">
                <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Business</h4>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                  <div className="space-y-1 sm:col-span-3">
                    <label className="text-xs font-semibold text-foreground">Company / Legal Name *</label>
                    <input
                      type="text"
                      value={form.companyName}
                      onChange={(e) => setForm({ ...form, companyName: e.target.value })}
                      placeholder="e.g. YOX INTERNATIONAL PVT LTD"
                      className="w-full px-3 py-2 text-sm bg-card border rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/20"
                    />
                    {errors.companyName && <p className="text-[11px] text-rose-600">{errors.companyName}</p>}
                  </div>

                  <div className="space-y-1 sm:col-span-2">
                    <label className="text-xs font-semibold text-foreground">Contact Person *</label>
                    <input
                      type="text"
                      value={form.contactPerson}
                      onChange={(e) => setForm({ ...form, contactPerson: e.target.value })}
                      placeholder="e.g. Savad PK"
                      className="w-full px-3 py-2 text-sm bg-card border rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/20"
                    />
                    {errors.contactPerson && <p className="text-[11px] text-rose-600">{errors.contactPerson}</p>}
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-foreground">Contact Number *</label>
                    <input
                      type="text"
                      value={form.contactPhone}
                      onChange={(e) => setForm({ ...form, contactPhone: e.target.value })}
                      placeholder="10-digit mobile"
                      className="w-full px-3 py-2 text-sm bg-card border rounded-xl font-mono focus:outline-none focus:ring-2 focus:ring-primary/20"
                    />
                    {errors.contactPhone && <p className="text-[11px] text-rose-600">{errors.contactPhone}</p>}
                  </div>
                </div>
              </div>

              {/* Address */}
              <div className="space-y-3 border-t pt-4">
                <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Address</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div className="space-y-1 sm:col-span-2">
                    <label className="text-xs font-semibold text-foreground">Address Line 1 *</label>
                    <input
                      type="text"
                      value={form.addressLine1}
                      onChange={(e) => setForm({ ...form, addressLine1: e.target.value })}
                      placeholder="Room No. 44-958, 2nd Floor, Chovva Co-operative Rural Bank Limited Building"
                      className="w-full px-3 py-2 text-sm bg-card border rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/20"
                    />
                    {errors.addressLine1 && <p className="text-[11px] text-rose-600">{errors.addressLine1}</p>}
                  </div>

                  <div className="space-y-1 sm:col-span-2">
                    <label className="text-xs font-semibold text-foreground">Address Line 2</label>
                    <input
                      type="text"
                      value={form.addressLine2 || ''}
                      onChange={(e) => setForm({ ...form, addressLine2: e.target.value })}
                      placeholder="e.g. Mele Chovva"
                      className="w-full px-3 py-2 text-sm bg-card border rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/20"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-foreground">City *</label>
                    <input
                      type="text"
                      value={form.city}
                      onChange={(e) => setForm({ ...form, city: e.target.value })}
                      placeholder="Kannur"
                      className="w-full px-3 py-2 text-sm bg-card border rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/20"
                    />
                    {errors.city && <p className="text-[11px] text-rose-600">{errors.city}</p>}
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-foreground">District *</label>
                    <input
                      type="text"
                      value={form.district}
                      onChange={(e) => setForm({ ...form, district: e.target.value })}
                      placeholder="Kannur"
                      className="w-full px-3 py-2 text-sm bg-card border rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/20"
                    />
                    {errors.district && <p className="text-[11px] text-rose-600">{errors.district}</p>}
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-foreground">State *</label>
                    <input
                      type="text"
                      value={form.state}
                      onChange={(e) => setForm({ ...form, state: e.target.value })}
                      placeholder="Kerala"
                      className="w-full px-3 py-2 text-sm bg-card border rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/20"
                    />
                    {errors.state && <p className="text-[11px] text-rose-600">{errors.state}</p>}
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-foreground">PIN Code *</label>
                    <input
                      type="text"
                      value={form.postalCode}
                      onChange={(e) => setForm({ ...form, postalCode: e.target.value })}
                      placeholder="670006"
                      className="w-full px-3 py-2 text-sm bg-card border rounded-xl font-mono focus:outline-none focus:ring-2 focus:ring-primary/20"
                    />
                    {errors.postalCode && <p className="text-[11px] text-rose-600">{errors.postalCode}</p>}
                  </div>

                  <div className="space-y-1 sm:col-span-2">
                    <label className="text-xs font-semibold text-foreground">Country *</label>
                    <input
                      type="text"
                      value={form.country}
                      onChange={(e) => setForm({ ...form, country: e.target.value })}
                      placeholder="India"
                      className="w-full px-3 py-2 text-sm bg-card border rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/20"
                    />
                    {errors.country && <p className="text-[11px] text-rose-600">{errors.country}</p>}
                  </div>
                </div>
              </div>

              {/* Configuration */}
              <div className="space-y-2.5 border-t pt-4">
                <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Configuration</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="flex items-center justify-between p-3 rounded-xl border bg-muted/20 cursor-pointer">
                    <span className="text-xs font-semibold text-foreground">Primary Pickup Location</span>
                    <input
                      type="checkbox"
                      checked={Boolean(form.isPrimary)}
                      disabled={editingWarehouse?.isPrimary}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          isPrimary: e.target.checked,
                          isActive: e.target.checked ? true : form.isActive,
                        })
                      }
                      className="w-4 h-4 text-primary rounded"
                    />
                  </label>

                  <label className="flex items-center justify-between p-3 rounded-xl border bg-muted/20 cursor-pointer">
                    <span className="text-xs font-semibold text-foreground">Active Status</span>
                    <input
                      type="checkbox"
                      checked={Boolean(form.isPrimary ? true : form.isActive)}
                      disabled={Boolean(form.isPrimary)}
                      onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                      className="w-4 h-4 text-primary rounded"
                    />
                  </label>
                </div>
              </div>

              <div className="border-t pt-4 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={closeWarehouseModal}
                  disabled={savingModal}
                  className="px-4 py-2 rounded-xl border text-xs font-semibold hover:bg-muted cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingModal}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-primary text-primary-foreground text-xs font-bold hover:bg-primary/90 disabled:opacity-50 cursor-pointer"
                >
                  {savingModal && <Loader2 size={13} className="animate-spin" />}
                  <span>{editingWarehouse ? 'Save Warehouse' : 'Create Warehouse'}</span>
                </button>
              </div>
            </form>
          </div>
          {warehouseFormGuard.prompt}
        </div>
      )}
    </>
  );
}
