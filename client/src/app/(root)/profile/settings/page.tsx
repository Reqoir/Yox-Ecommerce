'use client';

import React, { useState } from 'react';
import { useAuthStore } from '@/store/useAuthStore';
import { authApi } from '@/api/auth';
import { toast } from 'sonner';
import { useRouter } from 'next/navigation';
import {
  ShieldCheck,
  Smartphone,
  Bell,
  CheckCircle2,
  LogOut,
} from 'lucide-react';

export default function ProfileSettingsPage() {
  const router = useRouter();
  const { user, logoutUser } = useAuthStore();

  // Notification preferences (Local UI state)
  const [whatsappAlerts, setWhatsappAlerts] = useState(true);
  const [promotionalAlerts, setPromotionalAlerts] = useState(false);

  const rawPhone = (user?.phone || '').replace(/\D/g, '').slice(-10);
  const formattedPhone = rawPhone ? `+91 ${rawPhone.slice(0, 5)} ${rawPhone.slice(5)}` : 'Not linked';

  const handleLogout = async () => {
    try {
      await authApi.logout();
    } catch {
      // Ignored
    } finally {
      logoutUser();
      toast.success('Signed out successfully');
      router.push('/');
    }
  };

  return (
    <div className="space-y-7 animate-in fade-in duration-300">
      {/* Header */}
      <div className="border-b border-gray-100 pb-5">
        <h2 className="text-xl font-bold text-gray-900 tracking-tight">Account Settings</h2>
        <p className="text-xs text-gray-500 mt-1">
          Manage your security preferences, order notifications, and active session
        </p>
      </div>

      {/* ─── 1. LOGIN & SECURITY ────────────────────────────────────────────── */}
      <div className="space-y-4">
        <div className="flex items-center gap-2">
          <ShieldCheck size={18} className="text-[#C09B7A]" />
          <h3 className="text-xs font-bold text-gray-900 uppercase tracking-wider">
            Login & Security
          </h3>
        </div>

        {/* Primary Phone Auth Status Card */}
        <div className="bg-white border border-gray-200 rounded-sm p-5 space-y-4 shadow-2xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3.5">
              <div className="w-10 h-10 rounded-sm bg-neutral-900 text-white flex items-center justify-center shrink-0">
                <Smartphone size={20} className="text-[#C09B7A]" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-gray-900">
                    Phone & SMS OTP Authentication
                  </span>
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded-xs border border-emerald-200/60">
                    <CheckCircle2 size={11} className="text-emerald-600" /> ACTIVE
                  </span>
                </div>
                <p className="text-xs text-gray-500 font-mono mt-0.5">
                  Linked Number: <span className="text-gray-900 font-semibold">{formattedPhone}</span>
                </p>
              </div>
            </div>

            <span className="text-xs font-medium text-emerald-700 bg-emerald-50/70 px-3 py-1.5 rounded-sm border border-emerald-100 self-start sm:self-auto">
              Passwordless & Secure
            </span>
          </div>

          <div className="text-xs text-gray-500 bg-gray-50 p-3 rounded-xs leading-relaxed border border-gray-100">
            Every time you sign in on any device, you receive a dynamic 4-digit verification code directly to your phone. No password is needed for your storefront account.
          </div>
        </div>
      </div>

      {/* ─── 2. ORDER NOTIFICATIONS & PREFERENCES ───────────────────────────── */}
      <div className="space-y-4">
        <div className="flex items-center gap-2">
          <Bell size={18} className="text-[#C09B7A]" />
          <h3 className="text-xs font-bold text-gray-900 uppercase tracking-wider">
            Order Notifications
          </h3>
        </div>

        <div className="bg-white border border-gray-200 rounded-sm divide-y divide-gray-100 shadow-2xs">
          {/* SMS Tracking */}
          <div className="p-4 sm:p-5 flex items-center justify-between gap-4">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-gray-900">
                SMS Order Updates & OTPs
              </p>
              <p className="text-xs text-gray-500 mt-0.5">
                Instant delivery alerts, courier dispatch tracking, and security codes via SMS
              </p>
            </div>
            <span className="text-[11px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200/60 px-2 py-0.5 rounded-xs shrink-0 select-none">
              ALWAYS ON
            </span>
          </div>

          {/* WhatsApp Updates */}
          <div className="p-4 sm:p-5 flex items-center justify-between gap-4">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-gray-900">
                WhatsApp Delivery Tracking
              </p>
              <p className="text-xs text-gray-500 mt-0.5">
                Receive live tracking links and delivery confirmations on WhatsApp
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setWhatsappAlerts(!whatsappAlerts);
                toast.success(`WhatsApp updates ${!whatsappAlerts ? 'enabled' : 'disabled'}`);
              }}
              className={`w-11 h-6 rounded-full transition-colors relative cursor-pointer ${
                whatsappAlerts ? 'bg-black' : 'bg-gray-300'
              }`}
            >
              <span
                className={`w-4 h-4 bg-white rounded-full absolute top-1 transition-transform ${
                  whatsappAlerts ? 'right-1' : 'left-1'
                }`}
              />
            </button>
          </div>

          {/* Promotional Drops */}
          <div className="p-4 sm:p-5 flex items-center justify-between gap-4">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-gray-900">
                Exclusive Drops & Style Previews
              </p>
              <p className="text-xs text-gray-500 mt-0.5">
                Be the first to hear about seasonal collections, restocks, and private sales
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setPromotionalAlerts(!promotionalAlerts);
                toast.success(`Drop previews ${!promotionalAlerts ? 'enabled' : 'disabled'}`);
              }}
              className={`w-11 h-6 rounded-full transition-colors relative cursor-pointer ${
                promotionalAlerts ? 'bg-black' : 'bg-gray-300'
              }`}
            >
              <span
                className={`w-4 h-4 bg-white rounded-full absolute top-1 transition-transform ${
                  promotionalAlerts ? 'right-1' : 'left-1'
                }`}
              />
            </button>
          </div>
        </div>
      </div>

      {/* ─── 3. ACCOUNT ACTIONS ─────────────────────────────────────────────── */}
      <div className="space-y-4 pt-2">
        <div className="flex items-center gap-2">
          <LogOut size={18} className="text-gray-400" />
          <h3 className="text-xs font-bold text-gray-900 uppercase tracking-wider">
            Account Session
          </h3>
        </div>

        <div className="bg-white border border-gray-200 rounded-sm p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-2xs">
          <div>
            <p className="text-xs font-bold text-gray-900 uppercase tracking-wider">
              Active Browser Session
            </p>
            <p className="text-xs text-gray-500 mt-0.5">
              Securely sign out of this browser. Your cart and orders will be safely preserved.
            </p>
          </div>

          <button
            type="button"
            onClick={handleLogout}
            className="px-4 py-2 text-xs font-bold uppercase tracking-wider text-rose-600 hover:text-white hover:bg-rose-600 border border-rose-300 rounded-xs transition-colors cursor-pointer self-start sm:self-auto shrink-0 shadow-2xs"
          >
            Sign Out
          </button>
        </div>
      </div>
    </div>
  );
}
