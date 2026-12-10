'use client';

import { useState, useEffect, useRef, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { useAdminAuthStore } from '@/store/useAdminAuthStore';
import { authApi, AdminCandidateAccount } from '@/api/auth';
import { useMsg91Otp } from '@/hooks/useMsg91Otp';
import {
  PASSWORD_REQUIREMENT_MSG,
  getPasswordCriteria,
  isStrongPassword,
  extractAuthErrorMessage,
} from '@/lib/password-validation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ThemeToggle } from '@/components/common/ThemeToggle';
import {
  Loader2,
  Mail,
  Lock,
  Phone,
  Eye,
  EyeOff,
  ArrowRight,
  ArrowLeft,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  Users,
  ChevronRight,
  Check,
  X,
} from 'lucide-react';
import { toast } from 'sonner';

import { navItems, hasNavPermission } from '@/components/layout/AdminSidebar';

function AdminLoginContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const loginUser = useAdminAuthStore((state) => state.loginUser);
  const { sendOtp, retryOtp, verifyOtp, formatPhoneForMsg91, isLoading: isOtpLoading } = useMsg91Otp();

  // Mode: 'login' or 'forgot'
  const [mode, setMode] = useState<'login' | 'forgot'>('login');

  // Suspension alert state
  const [isSuspendedNotice, setIsSuspendedNotice] = useState(false);
  const [suspensionMessage, setSuspensionMessage] = useState('');

  // Login form state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);

  // Mobile OTP Forgot Password state (Admin & Staff)
  const [forgotStep, setForgotStep] = useState<'phone' | 'otp' | 'select-account' | 'new-password' | 'done'>('phone');
  const [forgotPhone, setForgotPhone] = useState('');
  const [otpDigits, setOtpDigits] = useState<string[]>(['', '', '', '']);
  const [otpCountdown, setOtpCountdown] = useState(0);
  const otpInputRefs = useRef<(HTMLInputElement | null)[]>([]);
  const [resetToken, setResetToken] = useState('');
  const [candidateAccounts, setCandidateAccounts] = useState<AdminCandidateAccount[]>([]);
  const [selectedUserId, setSelectedUserId] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);

  const passwordCriteria = getPasswordCriteria(newPassword);

  useEffect(() => {
    if (otpCountdown <= 0) return;
    const t = setTimeout(() => setOtpCountdown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [otpCountdown]);

  const resetForgotFlow = () => {
    setForgotStep('phone');
    setForgotPhone('');
    setOtpDigits(['', '', '', '']);
    setOtpCountdown(0);
    setResetToken('');
    setCandidateAccounts([]);
    setSelectedUserId('');
    setNewPassword('');
    setConfirmNewPassword('');
    setShowNewPassword(false);
  };

  // Detect suspension redirect or stored logout reason
  useEffect(() => {
    const isSuspendedParam = searchParams?.get('suspended') === 'true';
    const reasonInStorage = typeof window !== 'undefined' ? sessionStorage.getItem('yox_admin_logout_reason') : null;
    const storedMsg = typeof window !== 'undefined' ? sessionStorage.getItem('yox_admin_logout_message') : null;

    if (isSuspendedParam || reasonInStorage === 'suspended') {
      setIsSuspendedNotice(true);
      if (storedMsg) {
        setSuspensionMessage(storedMsg);
      }
      toast.error('Account Suspended: Your staff account has been suspended by the store administrator.', {
        duration: 8000,
        id: 'admin-suspended-notice',
      });
      if (typeof window !== 'undefined') {
        sessionStorage.removeItem('yox_admin_logout_reason');
        sessionStorage.removeItem('yox_admin_logout_message');
      }
    }
  }, [searchParams]);

  // Step 1: Send Mobile OTP for Admin / Staff password recovery
  const handleSendForgotOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanPhone = forgotPhone.replace(/\D/g, '');
    if (cleanPhone.length !== 10) {
      toast.error('Please enter your registered 10-digit mobile number');
      return;
    }

    setIsLoading(true);
    try {
      await sendOtp(cleanPhone);
      toast.success(`Verification OTP sent to +91 ${cleanPhone}`);
      setForgotStep('otp');
      setOtpCountdown(30);
      setOtpDigits(['', '', '', '']);
      setTimeout(() => {
        otpInputRefs.current[0]?.focus();
      }, 150);
    } catch (err: any) {
      const msg = extractAuthErrorMessage(err, 'Failed to send verification OTP');
      if (msg) toast.error(msg);
    } finally {
      setIsLoading(false);
    }
  };

  // Step 2: Verify Mobile OTP & check Admin/Staff candidate account(s)
  const handleVerifyForgotOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const fullOtp = otpDigits.join('');
    if (fullOtp.length !== 4) {
      toast.error('Please enter the complete 4-digit OTP');
      return;
    }

    setIsLoading(true);
    try {
      const verificationToken = await verifyOtp(fullOtp);
      const res = await authApi.verifyAdminForgotPasswordOtp({
        phone: formatPhoneForMsg91(forgotPhone),
        verificationToken,
      });

      setResetToken(res.resetToken);
      if (res.multipleAccounts && res.accounts && res.accounts.length > 1) {
        setCandidateAccounts(res.accounts);
        setForgotStep('select-account');
        return;
      }

      const targetId = res.user?.id || res.accounts?.[0]?.id;
      if (!targetId) {
        throw new Error('Could not resolve an active admin or staff account');
      }

      setSelectedUserId(targetId);
      setForgotStep('new-password');
      toast.success('Mobile verified! Create your new password.');
    } catch (err: any) {
      const msg = extractAuthErrorMessage(err, 'OTP verification failed');
      if (msg) toast.error(msg);
    } finally {
      setIsLoading(false);
    }
  };

  // Step 4: Confirm New Password after Mobile OTP verification
  const handleConfirmForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetToken || !selectedUserId) {
      toast.error('Reset session expired. Please verify your mobile number again.');
      setForgotStep('phone');
      return;
    }
    if (!isStrongPassword(newPassword)) {
      toast.error(PASSWORD_REQUIREMENT_MSG);
      return;
    }
    if (newPassword !== confirmNewPassword) {
      toast.error("Passwords don't match");
      return;
    }

    setIsLoading(true);
    try {
      const res = await authApi.confirmAdminForgotPassword({
        resetToken,
        userId: selectedUserId,
        newPassword,
      });
      setForgotStep('done');
      toast.success(res.message || 'Password updated successfully!');
    } catch (err: any) {
      const msg = extractAuthErrorMessage(err, 'Failed to reset password');
      if (msg) toast.error(msg);
    } finally {
      setIsLoading(false);
    }
  };

  // Handle standard Email + Password sign-in
  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) {
      toast.error('Please enter both work email and password');
      return;
    }

    try {
      setIsLoading(true);
      const user = await authApi.login({ email: email.trim(), password });

      loginUser(user, user.accessToken);
      toast.success('Logged in successfully');

      const userPermissions = user.permissions || [];
      const firstAllowed = navItems.find((item) =>
        hasNavPermission(item.permission, user, userPermissions)
      );
      router.push(firstAllowed?.href || '/admin');
    } catch (error: any) {
      const message = error.response?.data?.message || 'Invalid email or password';
      const isSuspended =
        message.toLowerCase().includes('suspended') ||
        message.toLowerCase().includes('deactivated') ||
        message.toLowerCase().includes('revoked');

      if (isSuspended) {
        setIsSuspendedNotice(true);
        setSuspensionMessage(message);
        toast.error('Account Suspended: ' + message, {
          duration: 8000,
          id: 'admin-login-suspended',
        });
      } else {
        const msg = extractAuthErrorMessage(error, 'Invalid email or password');
        if (msg) toast.error(msg);
      }
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col justify-between bg-[#F4F1EA] dark:bg-background text-foreground selection:bg-black/10">
      <header className="w-full max-w-6xl mx-auto p-4 sm:p-6 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <ThemeToggle collapsed={true} />
        </div>
      </header>

      <main className="w-full flex-1 flex items-center justify-center p-4">
        <div className="w-full max-w-[400px]">
          <div className="border border-black/10 dark:border-border bg-card p-6 sm:p-8 shadow-sm">
            {/* Brand Header */}
            <div className="flex flex-col items-center text-center mb-6">
              <Link
                href="/"
                className="h-10 px-3 py-1.5 bg-white dark:bg-card rounded-xl shadow-xs border border-border/60 flex items-center justify-center mb-4 transition-transform hover:scale-[1.02] cursor-pointer"
                title="YOX Fashion Store"
              >
                <img
                  src="/images/logo.png"
                  alt="YOX"
                  className="h-5 w-auto max-w-[100px] object-contain"
                />
              </Link>

              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-primary/5 text-primary text-[11px] font-semibold border border-primary/15 mb-2">
                <ShieldCheck className="h-3 w-3 text-primary" />
                <span>Admin Console</span>
              </div>

              <h1 className="text-xl font-bold tracking-tight text-foreground">
                {mode === 'login' ? 'Sign in to Dashboard' : 'Reset Admin / Staff Password'}
              </h1>
              <p className="text-xs text-muted-foreground mt-1">
                {mode === 'login'
                  ? 'Enter your administrative work credentials'
                  : 'Verify your registered mobile number via SMS OTP'}
              </p>
            </div>

            {isSuspendedNotice && (
              <div className="mb-5 p-3.5 rounded-xl bg-destructive/10 border border-destructive/25 text-destructive flex items-start gap-3 animate-in fade-in slide-in-from-top-2 duration-300">
                <div className="p-1.5 rounded-lg bg-destructive/15 shrink-0 mt-0.5">
                  <AlertTriangle className="h-4 w-4 text-destructive" />
                </div>
                <div className="space-y-1 flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-bold text-destructive tracking-wide uppercase">Account Suspended</p>
                    <button
                      type="button"
                      onClick={() => setIsSuspendedNotice(false)}
                      className="text-destructive/70 hover:text-destructive p-0.5 cursor-pointer -mr-1 transition-colors"
                      title="Dismiss notice"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <p className="text-[11.5px] text-destructive/90 leading-snug">
                    {suspensionMessage ||
                      'Your staff account has been suspended by the store administrator. Access has been revoked.'}
                  </p>
                </div>
              </div>
            )}

            {/* VIEW A: Email + Password Sign-In */}
            {mode === 'login' ? (
              <form onSubmit={handleLogin} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="email" className="text-xs font-semibold text-foreground">
                    Work Email
                  </Label>
                  <div className="relative">
                    <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <Input
                      id="email"
                      type="email"
                      placeholder="Work email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      required
                      autoComplete="email"
                      disabled={isLoading}
                      className="h-10 pl-9.5 text-sm bg-background/50 rounded-none border-border/80 focus-visible:bg-background"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="password" className="text-xs font-semibold text-foreground">
                      Password
                    </Label>
                    <button
                      type="button"
                      onClick={() => {
                        setMode('forgot');
                        resetForgotFlow();
                      }}
                      className="text-[11px] text-primary hover:underline font-medium cursor-pointer transition-colors"
                    >
                      Forgot password?
                    </button>
                  </div>
                  <div className="relative">
                    <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <Input
                      id="password"
                      type={showPassword ? 'text' : 'password'}
                      placeholder="Enter your password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                      autoComplete="current-password"
                      disabled={isLoading}
                      className="h-10 pl-9.5 pr-10 text-sm bg-background/50 rounded-none border-border/80 focus-visible:bg-background"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground p-1 transition-colors cursor-pointer"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <Button
                  type="submit"
                  disabled={isLoading}
                  className="w-full h-11 mt-1 rounded-none bg-black hover:bg-neutral-800 text-white font-semibold text-xs sm:text-sm shadow-none cursor-pointer transition-all flex items-center justify-center gap-2"
                >
                  {isLoading ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Signing in...</span>
                    </>
                  ) : (
                    <>
                      <span>Sign in to Dashboard</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </>
                  )}
                </Button>
              </form>
            ) : (
              /* VIEW B: Mobile OTP Password Recovery (Admin & Staff) */
              <div className="space-y-4">
                {forgotStep === 'phone' && (
                  <form onSubmit={handleSendForgotOtp} className="space-y-4">
                    <div className="space-y-1.5">
                      <Label htmlFor="admin-forgot-phone" className="text-xs font-semibold text-foreground">
                        Registered Mobile Number
                      </Label>
                      <div className="flex items-center">
                        <span className="inline-flex items-center justify-center h-10 px-3 text-xs font-semibold bg-muted border border-r-0 border-border/80">
                          +91
                        </span>
                        <div className="relative flex-1">
                          <Phone className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                          <Input
                            id="admin-forgot-phone"
                            type="tel"
                            maxLength={10}
                            placeholder="10-digit registered mobile"
                            value={forgotPhone}
                            onChange={(e) => setForgotPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                            required
                            disabled={isLoading || isOtpLoading}
                            className="h-10 pl-9.5 text-sm bg-background/50 rounded-none border-border/80 focus-visible:bg-background"
                          />
                        </div>
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        We will send a 4-digit SMS OTP to your registered Admin/Staff mobile number.
                      </p>
                    </div>

                    <Button
                      type="submit"
                      disabled={isLoading || isOtpLoading || forgotPhone.replace(/\D/g, '').length !== 10}
                      className="w-full h-11 rounded-none bg-black hover:bg-neutral-800 dark:bg-primary dark:hover:bg-primary/90 text-white font-semibold text-xs sm:text-sm shadow-none cursor-pointer transition-all flex items-center justify-center gap-2"
                    >
                      {isLoading || isOtpLoading ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          <span>Sending OTP...</span>
                        </>
                      ) : (
                        <>
                          <span>Send Verification OTP</span>
                          <ArrowRight className="h-3.5 w-3.5" />
                        </>
                      )}
                    </Button>
                  </form>
                )}

                {forgotStep === 'otp' && (
                  <form onSubmit={handleVerifyForgotOtp} className="space-y-4">
                    <p className="text-xs text-muted-foreground text-center">
                      Enter the 4-digit code sent to <strong className="text-foreground">+91 {forgotPhone}</strong>
                    </p>
                    <div className="grid grid-cols-4 gap-2 max-w-[240px] mx-auto">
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
                          className="w-full aspect-square text-center text-lg font-bold border border-border bg-background focus:outline-none focus:border-primary"
                        />
                      ))}
                    </div>

                    <div className="flex items-center justify-between text-xs">
                      <button
                        type="button"
                        onClick={() => setForgotStep('phone')}
                        className="text-muted-foreground hover:text-foreground cursor-pointer"
                      >
                        Edit number
                      </button>
                      <button
                        type="button"
                        disabled={otpCountdown > 0 || isOtpLoading}
                        onClick={async () => {
                          if (otpCountdown > 0) return;
                          await retryOtp();
                          setOtpCountdown(30);
                          toast.success('New OTP sent via SMS');
                        }}
                        className="text-primary font-semibold hover:underline disabled:opacity-50 cursor-pointer flex items-center gap-1"
                      >
                        <RotateCcw className="h-3 w-3" />
                        {otpCountdown > 0 ? `Resend in ${otpCountdown}s` : 'Resend OTP'}
                      </button>
                    </div>

                    <Button
                      type="submit"
                      disabled={isLoading || isOtpLoading || otpDigits.join('').length !== 4}
                      className="w-full h-11 rounded-none bg-black hover:bg-neutral-800 text-white font-semibold text-xs sm:text-sm cursor-pointer"
                    >
                      {isLoading || isOtpLoading ? (
                        <span className="flex items-center gap-2">
                          <Loader2 className="h-4 w-4 animate-spin" />
                          Verifying OTP...
                        </span>
                      ) : (
                        'Verify OTP'
                      )}
                    </Button>
                  </form>
                )}

                {forgotStep === 'select-account' && (
                  <div className="space-y-3">
                    <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                      <Users className="h-4 w-4 text-primary" />
                      <span>Choose Staff / Admin Account</span>
                    </div>
                    <div className="space-y-2 max-h-[240px] overflow-y-auto">
                      {candidateAccounts.map((acc) => (
                        <button
                          key={acc.id}
                          type="button"
                          onClick={() => {
                            setSelectedUserId(acc.id);
                            setForgotStep('new-password');
                          }}
                          className="w-full text-left p-3 border border-border hover:border-primary rounded-none flex items-center justify-between cursor-pointer transition-colors"
                        >
                          <div>
                            <p className="text-xs font-bold text-foreground">
                              {acc.fullName} {acc.roleName ? `(${acc.roleName})` : ''}
                            </p>
                            <p className="text-[11px] text-muted-foreground font-mono">{acc.maskedEmail}</p>
                          </div>
                          <ChevronRight className="h-4 w-4 text-muted-foreground" />
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {forgotStep === 'new-password' && (
                  <form onSubmit={handleConfirmForgotPassword} className="space-y-3.5">
                    <div className="space-y-1.5">
                      <Label htmlFor="admin-reset-new-pwd" className="text-xs font-semibold text-foreground">
                        New Password
                      </Label>
                      <div className="relative">
                        <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                        <Input
                          id="admin-reset-new-pwd"
                          type={showNewPassword ? 'text' : 'password'}
                          placeholder="Create strong password"
                          value={newPassword}
                          onChange={(e) => setNewPassword(e.target.value)}
                          required
                          disabled={isLoading}
                          className="h-10 pl-9.5 pr-10 text-sm bg-background/50 rounded-none border-border/80"
                        />
                        <button
                          type="button"
                          onClick={() => setShowNewPassword((p) => !p)}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground p-1 cursor-pointer"
                        >
                          {showNewPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      </div>
                      <div className="grid grid-cols-2 gap-1 pt-1 text-[10px]">
                        {[
                          { ok: passwordCriteria.minLength, label: '8+ characters' },
                          { ok: passwordCriteria.hasUppercase, label: 'Uppercase letter' },
                          { ok: passwordCriteria.hasLowercase, label: 'Lowercase letter' },
                          { ok: passwordCriteria.hasNumber, label: 'Number' },
                          { ok: passwordCriteria.hasSpecial, label: 'Special character' },
                        ].map((c) => (
                          <span key={c.label} className={`flex items-center gap-1 ${c.ok ? 'text-emerald-600 font-medium' : 'text-muted-foreground'}`}>
                            {c.ok ? <Check className="h-3 w-3" /> : <X className="h-3 w-3 opacity-50" />}
                            {c.label}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="admin-reset-confirm-pwd" className="text-xs font-semibold text-foreground">
                        Confirm Password
                      </Label>
                      <Input
                        id="admin-reset-confirm-pwd"
                        type={showNewPassword ? 'text' : 'password'}
                        placeholder="Re-enter password"
                        value={confirmNewPassword}
                        onChange={(e) => setConfirmNewPassword(e.target.value)}
                        required
                        disabled={isLoading}
                        className="h-10 text-sm bg-background/50 rounded-none border-border/80"
                      />
                    </div>

                    <Button
                      type="submit"
                      disabled={isLoading || !isStrongPassword(newPassword) || newPassword !== confirmNewPassword}
                      className="w-full h-11 rounded-none bg-black hover:bg-neutral-800 text-white font-semibold text-xs sm:text-sm cursor-pointer disabled:opacity-50"
                    >
                      {isLoading ? (
                        <span className="flex items-center gap-2">
                          <Loader2 className="h-4 w-4 animate-spin" />
                          Updating Password...
                        </span>
                      ) : (
                        'Reset Password'
                      )}
                    </Button>
                  </form>
                )}

                {forgotStep === 'done' && (
                  <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-700 dark:text-emerald-400 space-y-3 text-xs">
                    <p className="font-bold flex items-center gap-1.5">
                      <CheckCircle2 className="h-4 w-4" />
                      <span>Password Reset Complete</span>
                    </p>
                    <p>Your password has been updated and older sessions have been signed out.</p>
                    <Button
                      type="button"
                      onClick={() => {
                        setMode('login');
                        resetForgotFlow();
                      }}
                      className="w-full h-10 rounded-none bg-black hover:bg-neutral-800 text-white text-xs font-semibold cursor-pointer"
                    >
                      Sign in with New Password
                    </Button>
                  </div>
                )}

                {/* Back to Login link */}
                <div className="pt-2 text-center">
                  <button
                    type="button"
                    onClick={() => {
                      setMode('login');
                      resetForgotFlow();
                    }}
                    className="text-xs font-medium text-muted-foreground hover:text-foreground cursor-pointer inline-flex items-center gap-1"
                  >
                    <ArrowLeft className="h-3 w-3" />
                    <span>Back to Sign in</span>
                  </button>
                </div>
              </div>
            )}

            <div className="mt-6 pt-5 border-t border-border/60 text-center">
              <p className="text-[11px] text-muted-foreground leading-relaxed">
                Authorized staff access only. Password recovery is verified via your registered mobile number (OTP) or Store Owner reset.
              </p>
            </div>
          </div>
        </div>
      </main>

      <footer className="w-full text-center py-4 px-6">
        <p className="text-[11px] text-muted-foreground/70">
          YOX Fashion Store &bull; Internal Administration &bull; &copy; {new Date().getFullYear()}
        </p>
      </footer>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-background">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      }
    >
      <AdminLoginContent />
    </Suspense>
  );
}
