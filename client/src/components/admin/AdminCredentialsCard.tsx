'use client';

import React, { useState, useRef, useEffect, useMemo } from 'react';
import { useAdminAuthStore } from '@/store/useAdminAuthStore';
import { profileApi } from '@/api/profile';
import { useMsg91Otp } from '@/hooks/useMsg91Otp';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import {
  Mail,
  Phone,
  ShieldCheck,
  CheckCircle2,
  RotateCcw,
  Loader2,
  ArrowRight,
  Edit3,
  X,
  Check,
  Lock,
  Key,
  AlertTriangle,
  Info,
  ShieldAlert,
} from 'lucide-react';
import { toast } from 'sonner';
import { useUnsavedChanges } from '@/components/admin/unsaved-changes';

export function AdminCredentialsCard() {
  const { user, updateUser } = useAdminAuthStore();
  const { sendOtp, retryOtp, verifyOtp, isLoading: isOtpLoading } = useMsg91Otp();

  // Only the primary System Administrator (admin@yox.com) holds mutable owner credentials
  const isSuperAdmin = useMemo(() => {
    if (!user?.email) return false;
    return user.email.trim().toLowerCase() === 'admin@yox.com';
  }, [user]);

  // Active edit state: null | 'email' | 'phone'
  const [activeEdit, setActiveEdit] = useState<'email' | 'phone' | null>(null);

  // Email change state: 'input' -> 'otp'
  const [newEmail, setNewEmail] = useState('');
  const [emailOtpStep, setEmailOtpStep] = useState<'input' | 'otp'>('input');
  const [emailOtpDigits, setEmailOtpDigits] = useState<string[]>(['', '', '', '']);
  const [emailCountdown, setEmailCountdown] = useState(0);

  // Phone change multi-stage state: 'password' -> 'current_otp' -> 'new_phone' -> 'new_otp'
  const [phoneChangeStep, setPhoneChangeStep] = useState<
    'password' | 'current_otp' | 'new_phone' | 'new_otp'
  >('password');
  const [adminPassword, setAdminPassword] = useState('');
  const [phoneChangeSessionId, setPhoneChangeSessionId] = useState('');
  const [maskedCurrentPhone, setMaskedCurrentPhone] = useState('');
  const [currentOtpDigits, setCurrentOtpDigits] = useState<string[]>(['', '', '', '']);
  const [newPhone, setNewPhone] = useState('');
  const [maskedNewPhone, setMaskedNewPhone] = useState('');
  const [newOtpDigits, setNewOtpDigits] = useState<string[]>(['', '', '', '']);
  const [phoneCountdown, setPhoneCountdown] = useState(0);
  const [showRecoveryDialog, setShowRecoveryDialog] = useState(false);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const otpInputRefs = useRef<(HTMLInputElement | null)[]>([]);

  // Countdowns
  useEffect(() => {
    let timer: NodeJS.Timeout;
    if (emailCountdown > 0) {
      timer = setTimeout(() => setEmailCountdown((c) => c - 1), 1000);
    }
    return () => clearTimeout(timer);
  }, [emailCountdown]);

  useEffect(() => {
    let timer: NodeJS.Timeout;
    if (phoneCountdown > 0) {
      timer = setTimeout(() => setPhoneCountdown((c) => c - 1), 1000);
    }
    return () => clearTimeout(timer);
  }, [phoneCountdown]);

  // Cancel edit mode
  const cancelEdit = async () => {
    if (phoneChangeSessionId) {
      profileApi.cancelAdminPhoneChange(phoneChangeSessionId).catch(() => {});
    }

    setActiveEdit(null);
    setNewEmail('');
    setEmailOtpStep('input');
    setEmailOtpDigits(['', '', '', '']);

    setPhoneChangeStep('password');
    setAdminPassword('');
    setPhoneChangeSessionId('');
    setMaskedCurrentPhone('');
    setCurrentOtpDigits(['', '', '', '']);
    setNewPhone('');
    setMaskedNewPhone('');
    setNewOtpDigits(['', '', '', '']);
    setShowRecoveryDialog(false);
  };

  // Block navigation away while an email / phone change is in progress
  useUnsavedChanges({
    label: activeEdit === 'phone' ? 'your phone number change' : 'your email change',
    isDirty:
      activeEdit !== null &&
      Boolean(
        newEmail.trim() ||
          emailOtpStep === 'otp' ||
          adminPassword ||
          phoneChangeSessionId ||
          newPhone.trim()
      ),
    disableSave: true,
    onDiscard: () => {
      void cancelEdit();
    },
  });

  const currentDisplayPhone = user?.phone || '';

  // -------------------------------------------------------------
  // CHANGE EMAIL FLOW (Protected by OTP sent to current phone)
  // -------------------------------------------------------------
  const handleStartEmailChange = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newEmail.trim().toLowerCase();
    if (!clean || !clean.includes('@')) {
      toast.error('Please enter a valid new email address');
      return;
    }
    if (clean === user?.email?.toLowerCase()) {
      toast.error('New email must be different from your current email');
      return;
    }

    const currentPhoneClean = currentDisplayPhone.replace(/\D/g, '');
    setIsSubmitting(true);
    try {
      await sendOtp(currentPhoneClean);
      toast.success(`Verification OTP sent to your registered phone +91 ${currentPhoneClean}`);
      setEmailOtpStep('otp');
      setEmailCountdown(30);
      setEmailOtpDigits(['', '', '', '']);
      setTimeout(() => {
        otpInputRefs.current[0]?.focus();
      }, 150);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to send OTP code');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleVerifyEmailChange = async (e: React.FormEvent) => {
    e.preventDefault();
    const fullOtp = emailOtpDigits.join('');
    if (fullOtp.length !== 4) {
      toast.error('Please enter the 4-digit code');
      return;
    }

    setIsSubmitting(true);
    try {
      await verifyOtp(fullOtp);

      const updatedUser = await profileApi.updateProfile({
        email: newEmail.trim().toLowerCase(),
      });

      updateUser({ email: updatedUser.email });
      toast.success(`Official work email successfully updated to ${updatedUser.email}!`);
      cancelEdit();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || err?.message || 'Failed to update email address');
    } finally {
      setIsSubmitting(false);
    }
  };

  // -------------------------------------------------------------
  // SECURE MULTI-STAGE ADMIN PHONE CHANGE FLOW
  // -------------------------------------------------------------

  // STAGE 1: Verify Password & Initiate Session
  const handleStartPhoneChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminPassword.trim()) {
      toast.error('Please enter your administrator password to proceed');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await profileApi.initiateAdminPhoneChange(adminPassword);
      setPhoneChangeSessionId(res.sessionId);
      setMaskedCurrentPhone(res.maskedCurrentPhone);

      // Trigger MSG91 OTP to current registered phone
      const currentRaw = currentDisplayPhone.replace(/\D/g, '');
      await sendOtp(currentRaw);

      toast.success(
        `Password confirmed! 4-digit verification code sent to your registered mobile +91 ${res.maskedCurrentPhone}`
      );
      setPhoneChangeStep('current_otp');
      setPhoneCountdown(res.cooldownSeconds || 30);
      setCurrentOtpDigits(['', '', '', '']);
      setTimeout(() => {
        otpInputRefs.current[0]?.focus();
      }, 150);
    } catch (err: any) {
      toast.error(
        err?.response?.data?.message || err?.message || 'Password confirmation failed'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  // STAGE 2: Verify Current Registered Phone OTP
  const handleVerifyCurrentPhoneOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const fullOtp = currentOtpDigits.join('');
    if (fullOtp.length !== 4) {
      toast.error('Please enter the 4-digit code');
      return;
    }

    setIsSubmitting(true);
    try {
      // Verify with MSG91 widget to get verification token
      const token = await verifyOtp(fullOtp);

      // Submit verification token to backend
      const res = await profileApi.verifyCurrentAdminPhone(phoneChangeSessionId, token);

      toast.success(res.message || 'Current mobile verified! You can now specify your new mobile number.');
      setPhoneChangeStep('new_phone');
      setPhoneCountdown(0);
    } catch (err: any) {
      toast.error(
        err?.response?.data?.message || err?.message || 'Current mobile OTP verification failed'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  // STAGE 3: Submit New Phone Number & Trigger New OTP
  const handleSubmitNewPhone = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanNew = newPhone.replace(/\D/g, '');
    if (cleanNew.length < 10) {
      toast.error('Please enter a valid 10-digit mobile number');
      return;
    }

    const currentClean = currentDisplayPhone.replace(/\D/g, '');
    if (cleanNew === currentClean) {
      toast.error('New mobile number must be different from your current registered phone number');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await profileApi.requestNewAdminPhone(phoneChangeSessionId, cleanNew);
      setMaskedNewPhone(res.maskedNewPhone);

      // Trigger MSG91 OTP to new phone number
      await sendOtp(cleanNew);

      toast.success(`Verification OTP sent to new mobile +91 ${cleanNew}`);
      setPhoneChangeStep('new_otp');
      setPhoneCountdown(res.cooldownSeconds || 30);
      setNewOtpDigits(['', '', '', '']);
      setTimeout(() => {
        otpInputRefs.current[0]?.focus();
      }, 150);
    } catch (err: any) {
      toast.error(
        err?.response?.data?.message || err?.message || 'Failed to submit new mobile number'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  // STAGE 4: Verify New Phone OTP & Atomically Commit Update
  const handleVerifyNewPhoneOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const fullOtp = newOtpDigits.join('');
    if (fullOtp.length !== 4) {
      toast.error('Please enter the 4-digit code');
      return;
    }

    setIsSubmitting(true);
    try {
      // Verify with MSG91 widget to get verification token
      const token = await verifyOtp(fullOtp);

      // Submit token to backend to finalize update
      const res = await profileApi.verifyNewAdminPhone(phoneChangeSessionId, token);

      updateUser({ phone: res.phone });
      toast.success(`Administrator registered mobile successfully updated to +91 ${res.phone}!`);
      cancelEdit();
    } catch (err: any) {
      toast.error(
        err?.response?.data?.message || err?.message || 'New mobile OTP verification failed'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* ========================================================= */}
      {/* 1. Official Work Email Section                            */}
      {/* ========================================================= */}
      <div className="p-4 sm:p-5 rounded-2xl border bg-card transition-all">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-primary/10 text-primary shrink-0">
              <Mail className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                  Official Work Email
                </span>
                <Badge
                  variant="outline"
                  className="text-[10px] font-semibold bg-emerald-500/10 text-emerald-600 border-emerald-500/20"
                >
                  Login Identifier
                </Badge>
              </div>
              <p className="text-sm font-bold text-foreground mt-0.5">
                {user?.email || 'No email assigned'}
              </p>
            </div>
          </div>

          {isSuperAdmin ? (
            <span className="text-[11px] text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5 font-medium bg-emerald-500/10 px-2.5 py-1 rounded-lg border border-emerald-500/20 shrink-0">
              <ShieldCheck className="h-3 w-3" />
              <span>Primary Owner Identity</span>
            </span>
          ) : (
            <span className="text-[11px] text-muted-foreground flex items-center gap-1.5 font-medium bg-muted/40 px-2.5 py-1 rounded-lg border border-border/60 shrink-0">
              <Lock className="h-3 w-3 text-muted-foreground" />
              <span>Managed by Store Owner</span>
            </span>
          )}
        </div>

        {/* Inline Email Update Form */}
        {activeEdit === 'email' && (
          <div className="mt-4 pt-4 border-t border-border/60 bg-muted/20 p-4 rounded-xl space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-foreground flex items-center gap-1.5">
                <Lock className="h-3.5 w-3.5 text-primary" />
                Change Work Email Address
              </span>
              <button
                type="button"
                onClick={cancelEdit}
                className="text-muted-foreground hover:text-foreground p-1 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {emailOtpStep === 'input' ? (
              <form onSubmit={handleStartEmailChange} className="space-y-3">
                <div className="space-y-1">
                  <Label htmlFor="new-admin-email" className="text-xs font-medium text-foreground">
                    New Work Email Address <span className="text-destructive">*</span>
                  </Label>
                  <Input
                    id="new-admin-email"
                    type="email"
                    placeholder="e.g. owner@yox.com"
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    required
                    disabled={isSubmitting || isOtpLoading}
                    className="h-9 text-xs bg-background"
                  />
                  <p className="text-[11px] text-muted-foreground">
                    For security, a 4-digit verification code will be sent to your registered phone (+91 {currentDisplayPhone}).
                  </p>
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={cancelEdit}
                    className="h-8 text-xs cursor-pointer"
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    size="sm"
                    disabled={isSubmitting || isOtpLoading || !newEmail.includes('@')}
                    className="h-8 px-4 text-xs font-medium gap-1.5 bg-[#1A2E4C] hover:bg-[#132238] text-white cursor-pointer"
                  >
                    {isSubmitting || isOtpLoading ? (
                      <>
                        <Loader2 className="h-3 w-3 animate-spin" />
                        <span>Sending OTP...</span>
                      </>
                    ) : (
                      <>
                        <span>Send Phone OTP</span>
                        <ArrowRight className="h-3 w-3" />
                      </>
                    )}
                  </Button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleVerifyEmailChange} className="space-y-3">
                <div className="text-xs text-muted-foreground text-center">
                  Enter the 4-digit code sent to your phone <strong className="text-foreground">+91 {currentDisplayPhone}</strong>
                </div>

                <div className="flex items-center justify-center gap-2.5 my-2">
                  {emailOtpDigits.map((digit, idx) => (
                    <input
                      key={idx}
                      ref={(el) => {
                        otpInputRefs.current[idx] = el;
                      }}
                      type="text"
                      inputMode="numeric"
                      maxLength={1}
                      value={digit}
                      onChange={(e) => {
                        const char = e.target.value.replace(/\D/g, '').slice(-1);
                        const next = [...emailOtpDigits];
                        next[idx] = char;
                        setEmailOtpDigits(next);
                        if (char && idx < 3) otpInputRefs.current[idx + 1]?.focus();
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Backspace' && !emailOtpDigits[idx] && idx > 0) {
                          otpInputRefs.current[idx - 1]?.focus();
                        }
                      }}
                      className="w-10 h-10 text-center text-lg font-bold rounded-lg border border-border bg-background focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none transition-all shadow-xs"
                    />
                  ))}
                </div>

                <div className="flex items-center justify-between text-xs px-1">
                  <button
                    type="button"
                    onClick={() => setEmailOtpStep('input')}
                    className="text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      if (emailCountdown > 0) return;
                      await retryOtp();
                      setEmailCountdown(30);
                      toast.success('New code sent via SMS');
                    }}
                    disabled={emailCountdown > 0}
                    className="text-primary font-medium hover:underline disabled:opacity-50 cursor-pointer flex items-center gap-1"
                  >
                    <RotateCcw className="h-3 w-3" />
                    {emailCountdown > 0 ? `Resend in ${emailCountdown}s` : 'Resend Code'}
                  </button>
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={cancelEdit}
                    className="h-8 text-xs cursor-pointer"
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    size="sm"
                    disabled={isSubmitting || emailOtpDigits.join('').length !== 4}
                    className="h-8 px-4 text-xs font-medium gap-1.5 bg-[#1A2E4C] hover:bg-[#132238] text-white cursor-pointer"
                  >
                    {isSubmitting ? (
                      <>
                        <Loader2 className="h-3 w-3 animate-spin" />
                        <span>Updating...</span>
                      </>
                    ) : (
                      <>
                        <Check className="h-3 w-3" />
                        <span>Confirm & Update Email</span>
                      </>
                    )}
                  </Button>
                </div>
              </form>
            )}
          </div>
        )}
      </div>

      {/* ========================================================= */}
      {/* 2. Multi-Factor Admin Recovery Phone Section             */}
      {/* ========================================================= */}
      <div className="p-4 sm:p-5 rounded-2xl border bg-card transition-all">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-primary/10 text-primary shrink-0">
              <Phone className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                  Admin Recovery Phone Number
                </span>
                <Badge
                  variant="outline"
                  className="text-[10px] font-semibold bg-primary/10 text-primary border-primary/20"
                >
                  Dual-OTP Protected
                </Badge>
              </div>
              <p className="text-sm font-bold text-foreground mt-0.5 tracking-wide">
                +91 {currentDisplayPhone}
              </p>
            </div>
          </div>

          {isSuperAdmin ? (
            activeEdit !== 'phone' && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  cancelEdit();
                  setActiveEdit('phone');
                  setPhoneChangeStep('password');
                }}
                className="h-8.5 px-3.5 text-xs font-medium gap-1.5 cursor-pointer shrink-0"
              >
                <Edit3 className="h-3.5 w-3.5 text-muted-foreground" />
                <span>Change Number</span>
              </Button>
            )
          ) : (
            <span className="text-[11px] text-muted-foreground flex items-center gap-1.5 font-medium bg-muted/40 px-2.5 py-1 rounded-lg border border-border/60 shrink-0">
              <Lock className="h-3 w-3 text-muted-foreground" />
              <span>Managed by Store Owner</span>
            </span>
          )}
        </div>

        {/* Multi-Stage Phone Update Wizard */}
        {activeEdit === 'phone' && (
          <div className="mt-4 pt-4 border-t border-border/60 bg-muted/20 p-4 rounded-xl space-y-4">
            {/* Header & Step Badges */}
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-0.5 min-w-0">
                <span className="text-xs font-bold text-foreground flex items-center gap-1.5">
                  <ShieldCheck className="h-4 w-4 text-primary" />
                  Multi-Factor Admin Phone Change
                </span>
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <Badge
                    variant="outline"
                    className={`text-[10px] font-semibold ${
                      phoneChangeStep === 'password'
                        ? 'bg-primary text-white border-primary'
                        : 'bg-background text-muted-foreground'
                    }`}
                  >
                    1. Password
                  </Badge>
                  <ArrowRight className="h-2.5 w-2.5 text-muted-foreground" />
                  <Badge
                    variant="outline"
                    className={`text-[10px] font-semibold ${
                      phoneChangeStep === 'current_otp'
                        ? 'bg-primary text-white border-primary'
                        : phoneChangeStep === 'new_phone' || phoneChangeStep === 'new_otp'
                        ? 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20'
                        : 'bg-background text-muted-foreground'
                    }`}
                  >
                    2. Current Phone OTP
                  </Badge>
                  <ArrowRight className="h-2.5 w-2.5 text-muted-foreground" />
                  <Badge
                    variant="outline"
                    className={`text-[10px] font-semibold ${
                      phoneChangeStep === 'new_phone'
                        ? 'bg-primary text-white border-primary'
                        : 'bg-background text-muted-foreground'
                    }`}
                  >
                    3. New Phone
                  </Badge>
                  <ArrowRight className="h-2.5 w-2.5 text-muted-foreground" />
                  <Badge
                    variant="outline"
                    className={`text-[10px] font-semibold ${
                      phoneChangeStep === 'new_otp'
                        ? 'bg-primary text-white border-primary'
                        : 'bg-background text-muted-foreground'
                    }`}
                  >
                    4. New Phone OTP
                  </Badge>
                </div>
              </div>
              <button
                type="button"
                onClick={cancelEdit}
                className="text-muted-foreground hover:text-foreground p-1 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* ------------------------------------------------------------- */}
            {/* STEP 1: PASSWORD CONFIRMATION                                  */}
            {/* ------------------------------------------------------------- */}
            {phoneChangeStep === 'password' && (
              <form onSubmit={handleStartPhoneChangePassword} className="space-y-3.5">
                <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/20 text-[11px] text-amber-700 dark:text-amber-300 flex items-start gap-2">
                  <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>
                    <strong>Security Verification Required:</strong> You must confirm your administrative password before an OTP can be dispatched to your currently registered phone (+91 {currentDisplayPhone}).
                  </span>
                </div>

                <div className="space-y-1">
                  <Label htmlFor="admin-phone-pwd" className="text-xs font-medium text-foreground">
                    Current Admin Password <span className="text-destructive">*</span>
                  </Label>
                  <div className="relative">
                    <Key className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      id="admin-phone-pwd"
                      type="password"
                      placeholder="Enter your administrator password"
                      value={adminPassword}
                      onChange={(e) => setAdminPassword(e.target.value)}
                      required
                      disabled={isSubmitting}
                      className="h-9 pl-9 text-xs bg-background"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between text-xs pt-1">
                  <button
                    type="button"
                    onClick={() => setShowRecoveryDialog(true)}
                    className="text-[11px] text-muted-foreground hover:text-primary underline flex items-center gap-1 cursor-pointer"
                  >
                    <Info className="h-3 w-3" />
                    Lost access to your registered phone?
                  </button>

                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={cancelEdit}
                      className="h-8 text-xs cursor-pointer"
                    >
                      Cancel
                    </Button>
                    <Button
                      type="submit"
                      size="sm"
                      disabled={isSubmitting || !adminPassword.trim()}
                      className="h-8 px-4 text-xs font-medium gap-1.5 bg-[#1A2E4C] hover:bg-[#132238] text-white cursor-pointer"
                    >
                      {isSubmitting ? (
                        <>
                          <Loader2 className="h-3 w-3 animate-spin" />
                          <span>Verifying Password...</span>
                        </>
                      ) : (
                        <>
                          <span>Verify & Send Current OTP</span>
                          <ArrowRight className="h-3 w-3" />
                        </>
                      )}
                    </Button>
                  </div>
                </div>
              </form>
            )}

            {/* ------------------------------------------------------------- */}
            {/* STEP 2: VERIFY CURRENT REGISTERED PHONE OTP                    */}
            {/* ------------------------------------------------------------- */}
            {phoneChangeStep === 'current_otp' && (
              <form onSubmit={handleVerifyCurrentPhoneOtp} className="space-y-3">
                <div className="text-xs text-muted-foreground text-center">
                  Enter the 4-digit code sent to your registered phone <strong className="text-foreground">+91 {maskedCurrentPhone || currentDisplayPhone}</strong>
                </div>

                <div className="flex items-center justify-center gap-2.5 my-2">
                  {currentOtpDigits.map((digit, idx) => (
                    <input
                      key={idx}
                      ref={(el) => {
                        otpInputRefs.current[idx] = el;
                      }}
                      type="text"
                      inputMode="numeric"
                      maxLength={1}
                      value={digit}
                      onChange={(e) => {
                        const char = e.target.value.replace(/\D/g, '').slice(-1);
                        const next = [...currentOtpDigits];
                        next[idx] = char;
                        setCurrentOtpDigits(next);
                        if (char && idx < 3) otpInputRefs.current[idx + 1]?.focus();
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Backspace' && !currentOtpDigits[idx] && idx > 0) {
                          otpInputRefs.current[idx - 1]?.focus();
                        }
                      }}
                      className="w-10 h-10 text-center text-lg font-bold rounded-lg border border-border bg-background focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none transition-all shadow-xs"
                    />
                  ))}
                </div>

                <div className="flex items-center justify-between text-xs px-1">
                  <button
                    type="button"
                    onClick={() => setPhoneChangeStep('password')}
                    className="text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      if (phoneCountdown > 0) return;
                      await retryOtp();
                      setPhoneCountdown(30);
                      toast.success('New OTP code sent to registered phone');
                    }}
                    disabled={phoneCountdown > 0}
                    className="text-primary font-medium hover:underline disabled:opacity-50 cursor-pointer flex items-center gap-1"
                  >
                    <RotateCcw className="h-3 w-3" />
                    {phoneCountdown > 0 ? `Resend in ${phoneCountdown}s` : 'Resend Code'}
                  </button>
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={cancelEdit}
                    className="h-8 text-xs cursor-pointer"
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    size="sm"
                    disabled={isSubmitting || isOtpLoading || currentOtpDigits.join('').length !== 4}
                    className="h-8 px-4 text-xs font-medium gap-1.5 bg-[#1A2E4C] hover:bg-[#132238] text-white cursor-pointer"
                  >
                    {isSubmitting || isOtpLoading ? (
                      <>
                        <Loader2 className="h-3 w-3 animate-spin" />
                        <span>Verifying Current Phone...</span>
                      </>
                    ) : (
                      <>
                        <Check className="h-3 w-3" />
                        <span>Verify Current Phone</span>
                      </>
                    )}
                  </Button>
                </div>
              </form>
            )}

            {/* ------------------------------------------------------------- */}
            {/* STEP 3: ENTER NEW MOBILE NUMBER                                */}
            {/* ------------------------------------------------------------- */}
            {phoneChangeStep === 'new_phone' && (
              <form onSubmit={handleSubmitNewPhone} className="space-y-3">
                <div className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-[11px] text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                  <span>
                    Existing phone verified! Please enter your new 10-digit mobile number.
                  </span>
                </div>

                <div className="space-y-1">
                  <Label htmlFor="new-admin-phone" className="text-xs font-medium text-foreground">
                    New Mobile Number <span className="text-destructive">*</span>
                  </Label>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-muted-foreground">
                      +91
                    </span>
                    <Input
                      id="new-admin-phone"
                      type="tel"
                      maxLength={10}
                      placeholder="e.g. 7594830618"
                      value={newPhone}
                      onChange={(e) => setNewPhone(e.target.value.replace(/\D/g, ''))}
                      required
                      disabled={isSubmitting || isOtpLoading}
                      className="h-9 pl-12 text-xs bg-background font-medium tracking-wide"
                    />
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    A separate verification code will be sent to this new mobile number.
                  </p>
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={cancelEdit}
                    className="h-8 text-xs cursor-pointer"
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    size="sm"
                    disabled={isSubmitting || isOtpLoading || newPhone.length < 10}
                    className="h-8 px-4 text-xs font-medium gap-1.5 bg-[#1A2E4C] hover:bg-[#132238] text-white cursor-pointer"
                  >
                    {isSubmitting || isOtpLoading ? (
                      <>
                        <Loader2 className="h-3 w-3 animate-spin" />
                        <span>Sending OTP...</span>
                      </>
                    ) : (
                      <>
                        <span>Send OTP to New Phone</span>
                        <ArrowRight className="h-3 w-3" />
                      </>
                    )}
                  </Button>
                </div>
              </form>
            )}

            {/* ------------------------------------------------------------- */}
            {/* STEP 4: VERIFY NEW PHONE OTP & FINALIZE                        */}
            {/* ------------------------------------------------------------- */}
            {phoneChangeStep === 'new_otp' && (
              <form onSubmit={handleVerifyNewPhoneOtp} className="space-y-3">
                <div className="text-xs text-muted-foreground text-center">
                  Enter the 4-digit code sent to your new phone <strong className="text-foreground">+91 {newPhone}</strong>
                </div>

                <div className="flex items-center justify-center gap-2.5 my-2">
                  {newOtpDigits.map((digit, idx) => (
                    <input
                      key={idx}
                      ref={(el) => {
                        otpInputRefs.current[idx] = el;
                      }}
                      type="text"
                      inputMode="numeric"
                      maxLength={1}
                      value={digit}
                      onChange={(e) => {
                        const char = e.target.value.replace(/\D/g, '').slice(-1);
                        const next = [...newOtpDigits];
                        next[idx] = char;
                        setNewOtpDigits(next);
                        if (char && idx < 3) otpInputRefs.current[idx + 1]?.focus();
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Backspace' && !newOtpDigits[idx] && idx > 0) {
                          otpInputRefs.current[idx - 1]?.focus();
                        }
                      }}
                      className="w-10 h-10 text-center text-lg font-bold rounded-lg border border-border bg-background focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none transition-all shadow-xs"
                    />
                  ))}
                </div>

                <div className="flex items-center justify-between text-xs px-1">
                  <button
                    type="button"
                    onClick={() => setPhoneChangeStep('new_phone')}
                    className="text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    Change new number
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      if (phoneCountdown > 0) return;
                      await retryOtp();
                      setPhoneCountdown(30);
                      toast.success('New code sent via SMS');
                    }}
                    disabled={phoneCountdown > 0}
                    className="text-primary font-medium hover:underline disabled:opacity-50 cursor-pointer flex items-center gap-1"
                  >
                    <RotateCcw className="h-3 w-3" />
                    {phoneCountdown > 0 ? `Resend in ${phoneCountdown}s` : 'Resend Code'}
                  </button>
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={cancelEdit}
                    className="h-8 text-xs cursor-pointer"
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    size="sm"
                    disabled={isSubmitting || isOtpLoading || newOtpDigits.join('').length !== 4}
                    className="h-8 px-4 text-xs font-medium gap-1.5 bg-[#1A2E4C] hover:bg-[#132238] text-white cursor-pointer"
                  >
                    {isSubmitting || isOtpLoading ? (
                      <>
                        <Loader2 className="h-3 w-3 animate-spin" />
                        <span>Finalizing Update...</span>
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="h-3 w-3" />
                        <span>Verify & Save Phone</span>
                      </>
                    )}
                  </Button>
                </div>
              </form>
            )}

            {/* Recovery Protocol Dialog / Alert */}
            {showRecoveryDialog && (
              <div className="p-3.5 rounded-xl border border-destructive/30 bg-destructive/5 text-xs space-y-2 mt-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-destructive flex items-center gap-1.5">
                    <AlertTriangle className="h-4 w-4" />
                    Offline Account Recovery Protocol
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowRecoveryDialog(false)}
                    className="text-muted-foreground hover:text-foreground"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <p className="text-muted-foreground text-[11px] leading-relaxed">
                  To protect the store against unauthorized account takeover, <strong>online bypass of existing-number verification is strictly prohibited</strong>.
                </p>
                <p className="text-muted-foreground text-[11px] leading-relaxed">
                  If your registered phone number is lost, deactivated, or permanently inaccessible, an authorized system operator must perform offline recovery directly on the production server console using authenticated root SSH credentials.
                </p>
              </div>
            )}
          </div>
        )}
      </div>

      {!isSuperAdmin && (
        <div className="p-3.5 rounded-xl bg-muted/20 border border-border/60 text-xs text-muted-foreground flex items-center gap-2.5">
          <Lock className="h-4 w-4 text-muted-foreground shrink-0" />
          <span>
            Official work email and contact phone are company credentials managed by the store administrator. To update your work email or phone number, please contact your store owner.
          </span>
        </div>
      )}
    </div>
  );
}
