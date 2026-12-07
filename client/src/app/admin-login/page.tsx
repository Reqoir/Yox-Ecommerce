'use client';

import { useState, useEffect, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { useAdminAuthStore } from '@/store/useAdminAuthStore';
import { authApi } from '@/api/auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ThemeToggle } from '@/components/common/ThemeToggle';
import {
  Loader2,
  Mail,
  Lock,
  Eye,
  EyeOff,
  ArrowRight,
  ArrowLeft,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  X,
} from 'lucide-react';
import { toast } from 'sonner';

import { navItems, hasNavPermission } from '@/components/layout/AdminSidebar';

function AdminLoginContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const loginUser = useAdminAuthStore((state) => state.loginUser);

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

  // Forgot password email reset state
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotSent, setForgotSent] = useState(false);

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
      // Clear from session storage
      if (typeof window !== 'undefined') {
        sessionStorage.removeItem('yox_admin_logout_reason');
        sessionStorage.removeItem('yox_admin_logout_message');
      }
    }
  }, [searchParams]);

  // Request password reset link via registered work email
  const handleSendForgotEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = forgotEmail.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      toast.error('Please enter your registered work email address');
      return;
    }

    setIsLoading(true);
    try {
      const res = await authApi.forgotPassword(cleanEmail);
      setForgotSent(true);
      toast.success(res?.message || 'Password reset instructions sent to your email.');
    } catch (err: any) {
      toast.error(err?.response?.data?.message || err?.message || 'Failed to request password reset');
    } finally {
      setIsLoading(false);
    }
  };

  // Handle standard password sign-in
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

      // Determine destination based on user permissions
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
        toast.error(message);
      }
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col justify-between bg-[#F4F1EA] dark:bg-background text-foreground selection:bg-black/10">
      {/* Top Bar with Return to Store and Theme Toggle */}
      <header className="w-full max-w-6xl mx-auto p-4 sm:p-6 flex items-center justify-between">


        <div className="flex items-center gap-2">
          <ThemeToggle collapsed={true} />
        </div>
      </header>

      {/* Main Center Card */}
      <main className="w-full flex-1 flex items-center justify-center p-4">
        <div className="w-full max-w-[400px]">
          {/* Elevation Card */}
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
                {mode === 'login' ? 'Sign in to Dashboard' : 'Reset Admin Password'}
              </h1>
              <p className="text-xs text-muted-foreground mt-1">
                {mode === 'login'
                  ? 'Enter your administrative work credentials'
                  : 'Enter your registered work email to reset your password'}
              </p>
            </div>

            {/* Suspended Account Alert Banner */}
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
                      'Your staff account has been suspended by the store administrator. Access has been revoked. Please contact your manager or store owner.'}
                  </p>
                </div>
              </div>
            )}

            {/* ======================================================== */}
            {/* VIEW A: Standard Email + Password Sign-in                */}
            {/* ======================================================== */}
            {mode === 'login' ? (
              <form onSubmit={handleLogin} className="space-y-4">
                {/* Work Email */}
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

                {/* Password with Eye toggle */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="password" className="text-xs font-semibold text-foreground">
                      Password
                    </Label>
                    <button
                      type="button"
                      onClick={() => {
                        setMode('forgot');
                        setForgotSent(false);
                        setForgotEmail(email);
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
                      title={showPassword ? 'Hide password' : 'Show password'}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                {/* Submit Button */}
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
              /* ======================================================== */
              /* VIEW B: Admin Password Recovery via Work Email           */
              /* ======================================================== */
              <div className="space-y-4">
                {forgotSent ? (
                  <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-700 dark:text-emerald-400 space-y-2 text-xs">
                    <p className="font-bold flex items-center gap-1.5">
                      <CheckCircle2 className="h-4 w-4" />
                      <span>Check Your Work Email</span>
                    </p>
                    <p>
                      If an active administrator or staff account exists for <strong>{forgotEmail}</strong>, a password reset link has been sent. You may also ask the Store Owner to reset your password from Staff Management.
                    </p>
                  </div>
                ) : (
                  <form onSubmit={handleSendForgotEmail} className="space-y-4">
                    <div className="space-y-1.5">
                      <Label htmlFor="admin-forgot-email" className="text-xs font-semibold text-foreground">
                        Registered Work Email
                      </Label>
                      <div className="relative">
                        <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                        <Input
                          id="admin-forgot-email"
                          type="email"
                          placeholder="Enter your work email"
                          value={forgotEmail}
                          onChange={(e) => setForgotEmail(e.target.value)}
                          required
                          disabled={isLoading}
                          className="h-10 pl-9.5 text-sm bg-background/50 rounded-none border-border/80 focus-visible:bg-background"
                        />
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        We will send a password reset link to your registered work email.
                      </p>
                    </div>

                    <Button
                      type="submit"
                      disabled={isLoading || !forgotEmail.includes('@')}
                      className="w-full h-11 rounded-none bg-black hover:bg-neutral-800 dark:bg-primary dark:hover:bg-primary/90 text-white font-semibold text-xs sm:text-sm shadow-none cursor-pointer transition-all flex items-center justify-center gap-2"
                    >
                      {isLoading ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          <span>Sending Reset Link...</span>
                        </>
                      ) : (
                        <>
                          <span>Send Reset Link</span>
                          <ArrowRight className="h-3.5 w-3.5" />
                        </>
                      )}
                    </Button>
                  </form>
                )}

                {/* Back to Login link */}
                <div className="pt-2 text-center">
                  <button
                    type="button"
                    onClick={() => {
                      setMode('login');
                      setForgotSent(false);
                    }}
                    className="text-xs font-medium text-muted-foreground hover:text-foreground cursor-pointer inline-flex items-center gap-1"
                  >
                    <ArrowLeft className="h-3 w-3" />
                    <span>Back to Sign in</span>
                  </button>
                </div>
              </div>
            )}

            {/* Subtle access notice */}
            <div className="mt-6 pt-5 border-t border-border/60 text-center">
              <p className="text-[11px] text-muted-foreground leading-relaxed">
                Authorized staff access only. Password recovery is handled via registered work email or Store Owner reset.
              </p>
            </div>
          </div>
        </div>
      </main>

      {/* Footer copyright */}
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
