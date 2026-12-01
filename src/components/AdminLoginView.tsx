import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  KeyRound,
  Lock,
  LogOut,
  Moon,
  Shield,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';

interface AdminLoginViewProps {
  onBackToPublic: () => void;
  onGoToUserDashboard: () => void;
}

export function AdminLoginView({
  onBackToPublic,
  onGoToUserDashboard,
}: AdminLoginViewProps) {
  const { firebaseUser, isAdmin, signInWithGoogle, signInWithEmail, resetPassword, signOut } =
    useAuth();
  const { theme, toggleTheme } = useTheme();
  const { toast } = useToast();

  const [mode, setMode] = useState<'login' | 'forgot'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const handleGoogleAdmin = async () => {
    setBusy(true);
    setErrorMsg('');
    try {
      await signInWithGoogle();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Google sign-in failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg('');
    try {
      if (mode === 'forgot') {
        await resetPassword(email.trim());
        toast('Password reset email sent', 'success', 'Check your inbox for reset instructions.');
        setMode('login');
      } else {
        await signInWithEmail(email.trim(), password);
      }
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      const rawMsg = err instanceof Error ? err.message : '';
      if (
        code === 'auth/operation-not-allowed' ||
        code === 'auth/admin-restricted-operation' ||
        rawMsg.includes('OPERATION_NOT_ALLOWED') ||
        rawMsg.includes('PASSWORD_LOGIN_DISABLED')
      ) {
        setErrorMsg(
          'Email/Password sign-in is disabled in Firebase Console for this project. Enable Email/Password under Authentication → Sign-in method, or use "Continue with Google (Admin)" above.'
        );
      } else if (
        code === 'auth/invalid-credential' ||
        code === 'auth/wrong-password' ||
        code === 'auth/user-not-found'
      ) {
        setErrorMsg('Invalid administrator email or password.');
      } else if (code === 'auth/invalid-email') {
        setErrorMsg('Please enter a valid administrator email address.');
      } else if (code === 'auth/too-many-requests') {
        setErrorMsg('Too many sign-in attempts. Please wait a moment and try again.');
      } else {
        setErrorMsg(rawMsg || 'Administrator sign-in failed.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSwitchAccount = async () => {
    setBusy(true);
    setErrorMsg('');
    try {
      await signOut();
      toast('Signed out. Sign in with an administrator account.', 'info');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] dark:bg-[#060A13] ch-hero-ambient text-slate-900 dark:text-slate-100">
      {/* Top utility bar */}
      <header className="h-16 px-4 sm:px-6 border-b border-slate-200/80 dark:border-slate-800/80 bg-white/85 dark:bg-[#060A13]/85 backdrop-blur-md flex items-center justify-between">
        <button
          type="button"
          onClick={onBackToPublic}
          className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to ClientHunt AI
        </button>
        <button
          type="button"
          onClick={toggleTheme}
          className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          aria-label="Toggle color theme"
        >
          {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>
      </header>

      {/* Main Admin Auth Card */}
      <main className="flex-1 flex items-center justify-center p-4 sm:p-8">
        <div className="w-full max-w-md rounded-2xl border border-slate-200/90 dark:border-slate-800/80 bg-white dark:bg-[#0F172A] p-6 sm:p-8 shadow-sm space-y-6">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-violet-600/10 dark:bg-violet-500/15 border border-violet-500/30 flex items-center justify-center shrink-0">
              <Shield className="w-5 h-5 text-violet-600 dark:text-violet-400" />
            </div>
            <div>
              <p className="text-xs font-semibold text-violet-600 dark:text-violet-400">
                ClientHunt AI · Admin Console
              </p>
              <h1 className="mt-0.5 text-2xl font-bold text-slate-950 dark:text-white">
                Administrator Sign-In
              </h1>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Dedicated portal for authorized platform administrators. Standard user registration and onboarding are disabled here.
              </p>
            </div>
          </div>

          {firebaseUser && !isAdmin ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-amber-300 dark:border-amber-800/80 bg-amber-50/80 dark:bg-amber-950/30 p-4 space-y-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-amber-900 dark:text-amber-200">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>Administrator Access Required</span>
                </div>
                <p className="text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
                  You are currently signed in as{' '}
                  <strong className="font-mono">{firebaseUser.email || firebaseUser.uid}</strong>, which does not have administrator privileges.
                </p>
              </div>

              <div className="space-y-2.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleSwitchAccount}
                  className="w-full py-2.5 px-4 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  <LogOut className="w-4 h-4" />
                  Sign Out &amp; Switch to Admin Account
                </button>
                <button
                  type="button"
                  onClick={onGoToUserDashboard}
                  className="w-full py-2.5 px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Open Standard User Workspace
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {errorMsg && (
                <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300 leading-relaxed">
                  {errorMsg}
                </div>
              )}

              {mode === 'login' && (
                <>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleGoogleAdmin}
                    className="w-full py-2.5 px-4 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070C17] hover:bg-slate-50 dark:hover:bg-slate-800 text-sm font-semibold text-slate-900 dark:text-white flex items-center justify-center gap-2.5 transition-colors cursor-pointer disabled:opacity-60"
                  >
                    <ShieldCheck className="w-4 h-4 text-violet-600 dark:text-violet-400" />
                    Continue with Google (Admin)
                  </button>

                  <div className="flex items-center gap-3">
                    <div className="flex-1 h-px bg-slate-200 dark:bg-slate-800" />
                    <span className="text-xs text-slate-400">or admin email</span>
                    <div className="flex-1 h-px bg-slate-200 dark:bg-slate-800" />
                  </div>
                </>
              )}

              <form onSubmit={handleEmailSubmit} className="space-y-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Administrator Email
                  </label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="admin@domain.com"
                    autoComplete="email"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm text-slate-900 dark:text-white"
                  />
                </div>

                {mode === 'login' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Password
                    </label>
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter password"
                      autoComplete="current-password"
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm text-slate-900 dark:text-white"
                    />
                  </div>
                )}

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-2.5 px-4 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-sm font-semibold transition-colors cursor-pointer disabled:opacity-60 flex items-center justify-center gap-2"
                >
                  {mode === 'login' ? <Lock className="w-4 h-4" /> : <KeyRound className="w-4 h-4" />}
                  {busy
                    ? 'Verifying...'
                    : mode === 'login'
                      ? 'Sign In to Admin Console'
                      : 'Send Admin Password Reset'}
                </button>
              </form>

              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                {mode === 'login' ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setErrorMsg('');
                        setMode('forgot');
                      }}
                      className="hover:text-violet-600 dark:hover:text-violet-400 cursor-pointer"
                    >
                      Forgot password?
                    </button>
                    <span className="font-mono text-[11px]">Route: /admin</span>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setErrorMsg('');
                      setMode('login');
                    }}
                    className="font-semibold text-violet-600 dark:text-violet-400 cursor-pointer"
                  >
                    ← Back to Admin Sign-In
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
