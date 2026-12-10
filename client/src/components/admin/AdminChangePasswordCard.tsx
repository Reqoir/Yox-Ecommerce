'use client';

import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  Key,
  Eye,
  EyeOff,
  CheckCircle2,
  XCircle,
  ShieldCheck,
  KeyRound,
  Lock,
  RefreshCw,
  Copy,
  Check,
  Loader2,
  AlertCircle,
  Phone,
  RotateCcw,
  ArrowLeft,
  ArrowRight,
} from 'lucide-react';
import { toast } from 'sonner';
import { authApi } from '@/api/auth';
import { useAdminAuthStore } from '@/store/useAdminAuthStore';
import { useMsg91Otp } from '@/hooks/useMsg91Otp';
import { Button } from '@/components/ui/button';
import { useRouter } from 'next/navigation';
import {
  PASSWORD_REQUIREMENT_MSG,
  extractAuthErrorMessage,
} from '@/lib/password-validation';

interface Props {
  onSuccess?: () => void;
  className?: string;
  isModal?: boolean;
}

export function AdminChangePasswordCard({ onSuccess, className = '', isModal = false }: Props) {
  const router = useRouter();
  const { user, logoutUser } = useAdminAuthStore();
  const { sendOtp, retryOtp, verifyOtp, formatPhoneForMsg91, isLoading: isOtpLoading } = useMsg91Otp();

  // Mode: standard password change or forgot password with mobile OTP
  const [isForgotMode, setIsForgotMode] = useState(false);

  // Standard password change state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [copiedGenerated, setCopiedGenerated] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Mobile OTP Forgot Password state (works for both Admin & Staff with linked mobile)
  const [otpStep, setOtpStep] = useState<'send' | 'otp' | 'new-password'>('send');
  const [otpDigits, setOtpDigits] = useState<string[]>(['', '', '', '']);
  const [otpCountdown, setOtpCountdown] = useState(0);
  const [verifiedResetToken, setVerifiedResetToken] = useState('');
  const [verifiedUserId, setVerifiedUserId] = useState('');
  const otpInputRefs = useRef<(HTMLInputElement | null)[]>([]);

  const registeredDigits = (user?.phone || '').replace(/\D/g, '').slice(-10);

  useEffect(() => {
    if (otpCountdown <= 0) return;
    const t = setTimeout(() => setOtpCountdown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [otpCountdown]);

  // Real-time password strength checks
  const criteria = useMemo(() => {
    return {
      minLength: newPassword.length >= 8,
      hasUpper: /[A-Z]/.test(newPassword),
      hasLower: /[a-z]/.test(newPassword),
      hasNumber: /\d/.test(newPassword),
      hasSpecial: /[^A-Za-z0-9]/.test(newPassword),
    };
  }, [newPassword]);

  const strengthScore = useMemo(() => {
    let score = 0;
    if (criteria.minLength) score += 1;
    if (criteria.hasUpper) score += 1;
    if (criteria.hasLower) score += 1;
    if (criteria.hasNumber) score += 1;
    if (criteria.hasSpecial) score += 1;
    return score;
  }, [criteria]);

  const strengthConfig = useMemo(() => {
    if (!newPassword) {
      return { label: '', color: 'bg-muted', text: 'text-muted-foreground', percent: 0 };
    }
    if (strengthScore <= 2) {
      return { label: 'Weak', color: 'bg-rose-500', text: 'text-rose-500', percent: 25 };
    }
    if (strengthScore === 3) {
      return { label: 'Fair', color: 'bg-amber-500', text: 'text-amber-500', percent: 50 };
    }
    if (strengthScore === 4) {
      return { label: 'Good', color: 'bg-blue-500', text: 'text-blue-500', percent: 75 };
    }
    return { label: 'Strong & Secure', color: 'bg-emerald-500', text: 'text-emerald-500', percent: 100 };
  }, [strengthScore, newPassword]);

  const passwordsMatch = confirmPassword.length > 0 && newPassword === confirmPassword;
  const passwordsMismatch = confirmPassword.length > 0 && newPassword !== confirmPassword;
  const isFormValid =
    currentPassword.length > 0 &&
    newPassword.length >= 8 &&
    criteria.hasUpper &&
    criteria.hasLower &&
    criteria.hasNumber &&
    criteria.hasSpecial &&
    passwordsMatch;

  // Strong password generator helper
  const handleGeneratePassword = () => {
    const uppercase = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    const lowercase = 'abcdefghijkmnopqrstuvwxyz';
    const numbers = '23456789';
    const symbols = '!@#$%^&*()_+-=';
    const all = uppercase + lowercase + numbers + symbols;

    let generated = '';
    generated += uppercase[Math.floor(Math.random() * uppercase.length)];
    generated += lowercase[Math.floor(Math.random() * lowercase.length)];
    generated += numbers[Math.floor(Math.random() * numbers.length)];
    generated += symbols[Math.floor(Math.random() * symbols.length)];

    for (let i = 0; i < 12; i++) {
      generated += all[Math.floor(Math.random() * all.length)];
    }

    const shuffled = generated
      .split('')
      .sort(() => 0.5 - Math.random())
      .join('');

    setNewPassword(shuffled);
    setConfirmPassword(shuffled);
    setShowNewPassword(true);
    setShowConfirmPassword(true);
    setErrorMsg(null);

    if (navigator.clipboard) {
      navigator.clipboard.writeText(shuffled).then(() => {
        setCopiedGenerated(true);
        setTimeout(() => setCopiedGenerated(false), 2000);
      });
    }

    toast.success('Generated strong password and copied to clipboard!');
  };

  // Standard submit (with current password)
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!currentPassword) {
      setErrorMsg('Please enter your current password.');
      return;
    }

    if (!criteria.minLength) {
      setErrorMsg('New password must be at least 8 characters long.');
      return;
    }

    if (!criteria.hasUpper || !criteria.hasLower || !criteria.hasNumber || !criteria.hasSpecial) {
      setErrorMsg('New password must include uppercase, lowercase, number, and a special character.');
      return;
    }

    if (newPassword === currentPassword) {
      setErrorMsg('New password must be different from your current password.');
      return;
    }

    if (newPassword !== confirmPassword) {
      setErrorMsg('New password and confirmation password do not match.');
      return;
    }

    try {
      setIsSubmitting(true);
      const res = await authApi.changePassword({
        currentPassword,
        newPassword,
        confirmPassword,
      });

      toast.success(res?.message || 'Password changed successfully!');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      if (onSuccess) {
        onSuccess();
      }
    } catch (err: any) {
      const message =
        err?.response?.data?.message ||
        err?.response?.data?.error ||
        err?.message ||
        'Failed to update password. Please try again.';
      setErrorMsg(message);
      toast.error(message);
    } finally {
      setIsSubmitting(false);
    }
  };

  // -------------------------------------------------------------------
  // FORGOT PASSWORD VIA MOBILE NUMBER OTP (Admin & Staff)
  // -------------------------------------------------------------------
  const resetOtpFlowState = () => {
    setOtpStep('send');
    setOtpDigits(['', '', '', '']);
    setOtpCountdown(0);
    setVerifiedResetToken('');
    setVerifiedUserId('');
    setNewPassword('');
    setConfirmPassword('');
    setErrorMsg(null);
  };

  const handleSendForgotOtp = async () => {
    if (registeredDigits.length !== 10) {
      toast.error('No registered mobile number found on your account. Please ask your Store Administrator to assign one.');
      return;
    }
    setIsSubmitting(true);
    setErrorMsg(null);
    try {
      await sendOtp(registeredDigits);
      toast.success(`Verification OTP sent to +91 ${registeredDigits}`);
      setOtpStep('otp');
      setOtpCountdown(30);
      setOtpDigits(['', '', '', '']);
      setTimeout(() => {
        otpInputRefs.current[0]?.focus();
      }, 150);
    } catch (err: any) {
      const msg = extractAuthErrorMessage(err, 'Failed to send verification OTP');
      if (msg) {
        setErrorMsg(msg);
        toast.error(msg);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleVerifyForgotOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const fullOtp = otpDigits.join('');
    if (fullOtp.length !== 4) {
      toast.error('Please enter the 4-digit OTP');
      return;
    }

    setIsSubmitting(true);
    setErrorMsg(null);
    try {
      const verificationToken = await verifyOtp(fullOtp);
      const res = await authApi.verifyAdminForgotPasswordOtp({
        phone: formatPhoneForMsg91(registeredDigits),
        verificationToken,
        email: user?.email || undefined,
      });

      const targetId = user?.id || res.user?.id || res.accounts?.[0]?.id;
      if (!targetId || !res.resetToken) {
        throw new Error('Could not verify account identity');
      }

      setVerifiedResetToken(res.resetToken);
      setVerifiedUserId(targetId);
      setOtpStep('new-password');
      toast.success('Mobile verified! Set your new password below.');
    } catch (err: any) {
      const msg = extractAuthErrorMessage(err, 'Invalid or expired OTP');
      if (msg) {
        setErrorMsg(msg);
        toast.error(msg);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!criteria.minLength || !criteria.hasUpper || !criteria.hasLower || !criteria.hasNumber || !criteria.hasSpecial) {
      setErrorMsg(PASSWORD_REQUIREMENT_MSG);
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMsg('New password and confirmation password do not match.');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await authApi.confirmAdminForgotPassword({
        resetToken: verifiedResetToken,
        userId: verifiedUserId,
        newPassword,
      });

      toast.success(res.message || 'Password updated! Please sign in again.');
      await authApi.logout().catch(() => {});
      logoutUser();
      resetOtpFlowState();
      setIsForgotMode(false);
      if (onSuccess) onSuccess();
      router.push('/admin-login');
    } catch (err: any) {
      const msg = extractAuthErrorMessage(err, 'Failed to reset password');
      if (msg) {
        setErrorMsg(msg);
        toast.error(msg);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  // ===================================================================
  // RENDER: Forgot Password Mode (via Mobile OTP)
  // ===================================================================
  if (isForgotMode) {
    const canSubmitResetPwd =
      criteria.minLength &&
      criteria.hasUpper &&
      criteria.hasLower &&
      criteria.hasNumber &&
      criteria.hasSpecial &&
      passwordsMatch;

    return (
      <div className={`space-y-4 ${className}`}>
        <div className="flex items-center justify-between border-b pb-3">
          <div className="flex items-center gap-2">
            <div className="p-1.5 rounded-lg bg-primary/10 text-primary">
              <Phone size={14} />
            </div>
            <div>
              <span className="text-xs font-bold text-foreground block">
                Reset Password with Mobile OTP
              </span>
              <span className="text-[10px] text-muted-foreground">
                Verify your registered mobile number via SMS OTP
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setIsForgotMode(false);
              resetOtpFlowState();
            }}
            className="text-xs text-primary hover:underline font-medium inline-flex items-center gap-1 cursor-pointer"
          >
            <ArrowLeft size={12} />
            <span>Use current password</span>
          </button>
        </div>

        {errorMsg && (
          <div className="flex items-start gap-2.5 p-3 rounded-xl bg-destructive/10 border border-destructive/20 text-destructive text-xs">
            <AlertCircle size={15} className="shrink-0 mt-0.5" />
            <span className="font-medium">{errorMsg}</span>
          </div>
        )}

        {registeredDigits.length !== 10 ? (
          <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/20 text-xs text-amber-800 dark:text-amber-300 space-y-2">
            <p className="font-bold">No Mobile Number Linked</p>
            <p>
              Your account does not currently have a valid 10-digit mobile number assigned. Please ask the Store Administrator to add your mobile number in Staff Management so you can use OTP recovery.
            </p>
          </div>
        ) : otpStep === 'send' ? (
          <div className="space-y-3.5">
            <div className="p-3.5 rounded-xl bg-muted/40 border border-border/60 text-xs space-y-1">
              <p className="font-semibold text-foreground">Registered Mobile Number</p>
              <p className="font-mono text-sm font-bold text-primary">+91 {registeredDigits}</p>
              <p className="text-[11px] text-muted-foreground">
                We will send a 4-digit SMS verification code to confirm your identity.
              </p>
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setIsForgotMode(false);
                  resetOtpFlowState();
                }}
                className="text-xs cursor-pointer"
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={isSubmitting || isOtpLoading}
                onClick={handleSendForgotOtp}
                className="gap-1.5 text-xs font-bold bg-[#1A2E4C] hover:bg-[#132238] text-white cursor-pointer"
              >
                {isSubmitting || isOtpLoading ? (
                  <>
                    <Loader2 size={13} className="animate-spin" />
                    <span>Sending OTP...</span>
                  </>
                ) : (
                  <>
                    <span>Send SMS OTP</span>
                    <ArrowRight size={13} />
                  </>
                )}
              </Button>
            </div>
          </div>
        ) : otpStep === 'otp' ? (
          <form onSubmit={handleVerifyForgotOtp} className="space-y-4">
            <p className="text-xs text-muted-foreground text-center">
              Enter the 4-digit verification code sent to <strong className="text-foreground">+91 {registeredDigits}</strong>
            </p>
            <div className="flex items-center justify-center gap-2.5">
              {otpDigits.map((digit, idx) => (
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
                    const next = [...otpDigits];
                    next[idx] = char;
                    setOtpDigits(next);
                    if (char && idx < 3) otpInputRefs.current[idx + 1]?.focus();
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Backspace' && !otpDigits[idx] && idx > 0) {
                      otpInputRefs.current[idx - 1]?.focus();
                    }
                  }}
                  className="w-11 h-11 text-center text-lg font-bold rounded-xl border border-border bg-card focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none"
                />
              ))}
            </div>

            <div className="flex items-center justify-between text-xs px-1">
              <button
                type="button"
                onClick={() => setOtpStep('send')}
                className="text-muted-foreground hover:text-foreground cursor-pointer"
              >
                Back
              </button>
              <button
                type="button"
                onClick={async () => {
                  if (otpCountdown > 0) return;
                  await retryOtp();
                  setOtpCountdown(30);
                  toast.success('New OTP sent via SMS');
                }}
                disabled={otpCountdown > 0 || isOtpLoading}
                className="text-primary font-semibold hover:underline disabled:opacity-50 cursor-pointer flex items-center gap-1"
              >
                <RotateCcw size={12} />
                {otpCountdown > 0 ? `Resend in ${otpCountdown}s` : 'Resend OTP'}
              </button>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <Button
                type="submit"
                size="sm"
                disabled={isSubmitting || isOtpLoading || otpDigits.join('').length !== 4}
                className="gap-1.5 text-xs font-bold bg-[#1A2E4C] hover:bg-[#132238] text-white cursor-pointer"
              >
                {isSubmitting || isOtpLoading ? (
                  <>
                    <Loader2 size={13} className="animate-spin" />
                    <span>Verifying...</span>
                  </>
                ) : (
                  <>
                    <span>Verify OTP</span>
                    <ArrowRight size={13} />
                  </>
                )}
              </Button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleConfirmForgotPassword} className="space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-foreground">New Security Password</label>
                <button
                  type="button"
                  onClick={handleGeneratePassword}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary hover:text-primary/80 cursor-pointer"
                >
                  <KeyRound size={12} />
                  <span>Generate strong password</span>
                  {copiedGenerated && <Check size={12} className="text-emerald-500" />}
                </button>
              </div>
              <div className="relative">
                <input
                  type={showNewPassword ? 'text' : 'password'}
                  value={newPassword}
                  onChange={(e) => {
                    setNewPassword(e.target.value);
                    if (errorMsg) setErrorMsg(null);
                  }}
                  placeholder="Min 8 chars, upper, lower, number & symbol"
                  className="w-full pl-3.5 pr-10 py-2.5 text-sm bg-card border rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary font-mono"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowNewPassword((prev) => !prev)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground p-1 cursor-pointer"
                  tabIndex={-1}
                >
                  {showNewPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
              {newPassword && (
                <div className="flex items-center justify-between text-[11px] pt-1">
                  <span className={`font-semibold ${strengthConfig.text}`}>{strengthConfig.label}</span>
                  <span className="text-muted-foreground">{strengthScore}/5 requirements</span>
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-foreground">Confirm New Password</label>
              <div className="relative">
                <input
                  type={showConfirmPassword ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={(e) => {
                    setConfirmPassword(e.target.value);
                    if (errorMsg) setErrorMsg(null);
                  }}
                  placeholder="Re-enter new password"
                  className="w-full pl-3.5 pr-10 py-2.5 text-sm bg-card border rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary font-mono"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword((prev) => !prev)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground p-1 cursor-pointer"
                  tabIndex={-1}
                >
                  {showConfirmPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="submit"
                size="sm"
                disabled={!canSubmitResetPwd || isSubmitting}
                className="gap-1.5 px-4 text-xs font-bold bg-[#1A2E4C] hover:bg-[#132238] text-white cursor-pointer disabled:opacity-50"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 size={13} className="animate-spin" />
                    <span>Saving Password...</span>
                  </>
                ) : (
                  <>
                    <Key size={13} />
                    <span>Set New Password</span>
                  </>
                )}
              </Button>
            </div>
          </form>
        )}
      </div>
    );
  }

  // ===================================================================
  // RENDER: Standard Password Change Mode
  // ===================================================================
  return (
    <form onSubmit={handleSubmit} className={`space-y-5 ${className}`}>
      {errorMsg && (
        <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-destructive/10 border border-destructive/20 text-destructive text-xs animate-in fade-in-50">
          <AlertCircle size={16} className="shrink-0 mt-0.5" />
          <span className="font-medium">{errorMsg}</span>
        </div>
      )}

      {/* Current Password with Forgot Link */}
      <div className="space-y-1.5">
        <label className="text-xs font-bold text-foreground flex items-center justify-between">
          <span>Current Password</span>
          <button
            type="button"
            onClick={() => {
              setIsForgotMode(true);
              resetOtpFlowState();
            }}
            className="text-[11px] text-primary hover:underline font-semibold cursor-pointer transition-colors"
          >
            Forgot current password? Reset via Mobile OTP
          </button>
        </label>
        <div className="relative">
          <input
            type={showCurrentPassword ? 'text' : 'password'}
            value={currentPassword}
            onChange={(e) => {
              setCurrentPassword(e.target.value);
              if (errorMsg) setErrorMsg(null);
            }}
            placeholder="Enter your existing admin password"
            className="w-full pl-3.5 pr-10 py-2.5 text-sm bg-card border rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all font-mono"
            autoComplete="current-password"
            required
          />
          <button
            type="button"
            onClick={() => setShowCurrentPassword((prev) => !prev)}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors p-1 cursor-pointer"
            title={showCurrentPassword ? 'Hide password' : 'Show password'}
            tabIndex={-1}
          >
            {showCurrentPassword ? <EyeOff size={15} /> : <Eye size={15} />}
          </button>
        </div>
      </div>

      {/* New Password & Quick Generator */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <label className="text-xs font-bold text-foreground">New Security Password</label>
          <button
            type="button"
            onClick={handleGeneratePassword}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary hover:text-primary/80 transition-colors cursor-pointer"
          >
            <KeyRound size={12} className="text-primary" />
            <span>Generate strong password</span>
            {copiedGenerated && <Check size={12} className="text-emerald-500" />}
          </button>
        </div>
        <div className="relative">
          <input
            type={showNewPassword ? 'text' : 'password'}
            value={newPassword}
            onChange={(e) => {
              setNewPassword(e.target.value);
              if (errorMsg) setErrorMsg(null);
            }}
            placeholder="Min 8 characters with letters, numbers, and symbols"
            className="w-full pl-3.5 pr-10 py-2.5 text-sm bg-card border rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all font-mono"
            autoComplete="new-password"
            required
          />
          <button
            type="button"
            onClick={() => setShowNewPassword((prev) => !prev)}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors p-1 cursor-pointer"
            title={showNewPassword ? 'Hide password' : 'Show password'}
            tabIndex={-1}
          >
            {showNewPassword ? <EyeOff size={15} /> : <Eye size={15} />}
          </button>
        </div>

        {/* Live Strength Meter */}
        {newPassword.length > 0 && (
          <div className="space-y-1.5 pt-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-muted-foreground">Password strength:</span>
              <span className={`font-bold ${strengthConfig.text}`}>{strengthConfig.label}</span>
            </div>
            <div className="h-1.5 w-full bg-muted rounded-full overflow-hidden">
              <div
                className={`h-full transition-all duration-300 ${strengthConfig.color}`}
                style={{ width: `${strengthConfig.percent}%` }}
              />
            </div>
          </div>
        )}

        {/* Requirements Checklist */}
        <div className="grid grid-cols-2 gap-1.5 pt-2 text-[11px]">
          <div className={`flex items-center gap-1.5 ${criteria.minLength ? 'text-emerald-600 dark:text-emerald-400 font-medium' : 'text-muted-foreground'}`}>
            {criteria.minLength ? <CheckCircle2 size={13} className="shrink-0 text-emerald-500" /> : <div className="w-3 h-3 rounded-full border border-muted-foreground/40 shrink-0" />}
            <span>At least 8 characters</span>
          </div>

          <div className={`flex items-center gap-1.5 ${criteria.hasUpper && criteria.hasLower ? 'text-emerald-600 dark:text-emerald-400 font-medium' : 'text-muted-foreground'}`}>
            {criteria.hasUpper && criteria.hasLower ? <CheckCircle2 size={13} className="shrink-0 text-emerald-500" /> : <div className="w-3 h-3 rounded-full border border-muted-foreground/40 shrink-0" />}
            <span>Upper & lowercase</span>
          </div>

          <div className={`flex items-center gap-1.5 ${criteria.hasNumber ? 'text-emerald-600 dark:text-emerald-400 font-medium' : 'text-muted-foreground'}`}>
            {criteria.hasNumber ? <CheckCircle2 size={13} className="shrink-0 text-emerald-500" /> : <div className="w-3 h-3 rounded-full border border-muted-foreground/40 shrink-0" />}
            <span>At least 1 number</span>
          </div>

          <div className={`flex items-center gap-1.5 ${criteria.hasSpecial ? 'text-emerald-600 dark:text-emerald-400 font-medium' : 'text-muted-foreground'}`}>
            {criteria.hasSpecial ? <CheckCircle2 size={13} className="shrink-0 text-emerald-500" /> : <div className="w-3 h-3 rounded-full border border-muted-foreground/40 shrink-0" />}
            <span>Special character (!@#)</span>
          </div>
        </div>
      </div>

      {/* Confirm Password */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <label className="text-xs font-bold text-foreground">Confirm New Password</label>
          {passwordsMatch && (
            <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
              <CheckCircle2 size={12} />
              <span>Passwords match</span>
            </span>
          )}
          {passwordsMismatch && (
            <span className="text-[11px] font-semibold text-rose-500 flex items-center gap-1">
              <XCircle size={12} />
              <span>Passwords do not match</span>
            </span>
          )}
        </div>
        <div className="relative">
          <input
            type={showConfirmPassword ? 'text' : 'password'}
            value={confirmPassword}
            onChange={(e) => {
              setConfirmPassword(e.target.value);
              if (errorMsg) setErrorMsg(null);
            }}
            placeholder="Re-type your new security password"
            className={`w-full pl-3.5 pr-10 py-2.5 text-sm bg-card border rounded-xl focus:outline-none focus:ring-2 transition-all font-mono ${
              passwordsMatch
                ? 'border-emerald-500/50 focus:border-emerald-500 focus:ring-emerald-500/20'
                : passwordsMismatch
                ? 'border-rose-500/50 focus:border-rose-500 focus:ring-rose-500/20'
                : 'focus:ring-primary/20 focus:border-primary'
            }`}
            autoComplete="new-password"
            required
          />
          <button
            type="button"
            onClick={() => setShowConfirmPassword((prev) => !prev)}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors p-1 cursor-pointer"
            title={showConfirmPassword ? 'Hide password' : 'Show password'}
            tabIndex={-1}
          >
            {showConfirmPassword ? <EyeOff size={15} /> : <Eye size={15} />}
          </button>
        </div>
      </div>

      {/* Actions */}
      <div className="pt-2 flex items-center justify-end gap-2.5">
        {(currentPassword || newPassword || confirmPassword) && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setCurrentPassword('');
              setNewPassword('');
              setConfirmPassword('');
              setErrorMsg(null);
            }}
            disabled={isSubmitting}
            className="text-xs text-muted-foreground hover:text-foreground cursor-pointer"
          >
            Clear
          </Button>
        )}

        <Button
          type="submit"
          disabled={!isFormValid || isSubmitting}
          className="gap-2 px-5 py-2 rounded-xl text-xs font-bold shadow-xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed bg-[#1A2E4C] hover:bg-[#132238] text-white"
        >
          {isSubmitting ? (
            <>
              <Loader2 size={14} className="animate-spin" />
              <span>Updating Password...</span>
            </>
          ) : (
            <>
              <Key size={14} />
              <span>Update Password</span>
            </>
          )}
        </Button>
      </div>
    </form>
  );
}
