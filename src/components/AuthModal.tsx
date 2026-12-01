import React, { useEffect, useState } from 'react';
import { Briefcase, CheckCircle2, GraduationCap, Mail, RefreshCw, ShieldCheck, UserCheck, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

type OnboardingRole = 'student' | 'freelancer' | 'business';

function parseEmailAuthError(err: unknown): { message: string; isProviderDisabled: boolean } {
  const code = (err as { code?: string })?.code || '';
  const rawMessage = err instanceof Error ? err.message : '';

  if (
    code === 'auth/operation-not-allowed' ||
    code === 'auth/admin-restricted-operation' ||
    rawMessage.includes('OPERATION_NOT_ALLOWED') ||
    rawMessage.includes('PASSWORD_LOGIN_DISABLED')
  ) {
    return {
      isProviderDisabled: true,
      message:
        'Email/Password requires either a Railway database connection (RAILWAY_DATABASE_URL in Settings → Secrets) or enabling Email/Password in your own Firebase project. You can use Google Sign-In below right away.',
    };
  }
  if (code === 'auth/email-already-in-use') {
    return {
      isProviderDisabled: false,
      message: 'An account already exists with this email address. Try signing in or resetting your password.',
    };
  }
  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found'
  ) {
    return {
      isProviderDisabled: false,
      message: 'Invalid email or password. Please check your credentials or register a new account.',
    };
  }
  if (code === 'auth/invalid-email') {
    return { isProviderDisabled: false, message: 'Please enter a valid email address.' };
  }
  if (code === 'auth/weak-password') {
    return { isProviderDisabled: false, message: 'Password must be at least 6 characters long.' };
  }
  if (code === 'auth/too-many-requests') {
    return {
      isProviderDisabled: false,
      message: 'Too many failed attempts. Please wait a few minutes before trying again.',
    };
  }
  if (code === 'auth/user-disabled') {
    return { isProviderDisabled: false, message: 'This user account has been disabled.' };
  }
  if (code === 'auth/network-request-failed') {
    return {
      isProviderDisabled: false,
      message: 'Network error while reaching Firebase Auth. Please check your internet connection.',
    };
  }

  return {
    isProviderDisabled: false,
    message: rawMessage || 'Authentication failed. Please try again.',
  };
}

interface AuthModalProps {
  open: boolean;
  initialMode: 'login' | 'register';
  initialRole?: OnboardingRole;
  onClose: () => void;
  onSuccess: () => void;
  onOpenAdmin?: () => void;
}

export function AuthModal({
  open,
  initialMode,
  initialRole = 'freelancer',
  onClose,
  onSuccess,
  onOpenAdmin,
}: AuthModalProps) {
  const { signInWithGoogle, signInWithEmail, registerWithEmail, resetPassword, railwayAvailable } =
    useAuth();
  const { toast } = useToast();

  const [mode, setMode] = useState<'login' | 'register' | 'forgot'>(initialMode);
  const [role, setRole] = useState<OnboardingRole>(initialRole);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [providerDisabled, setProviderDisabled] = useState(false);

  useEffect(() => {
    if (open) {
      setMode(initialMode);
      setRole(initialRole);
      setErrorMsg('');
      setProviderDisabled(false);
    }
  }, [open, initialMode, initialRole]);

  if (!open) return null;

  const switchMode = (nextMode: 'login' | 'register' | 'forgot') => {
    setErrorMsg('');
    setProviderDisabled(false);
    setMode(nextMode);
  };

  const handleGoogle = async () => {
    setBusy(true);
    setErrorMsg('');
    setProviderDisabled(false);
    try {
      await signInWithGoogle(mode === 'register' ? role : undefined);
      toast('Signed in with Google', 'success');
      onSuccess();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in failed.';
      setErrorMsg(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setErrorMsg('Please enter your email address.');
      return;
    }
    if (mode !== 'forgot' && password.length < 6) {
      setErrorMsg('Password must be at least 6 characters.');
      return;
    }

    setBusy(true);
    setErrorMsg('');
    setProviderDisabled(false);
    try {
      if (mode === 'forgot') {
        await resetPassword(cleanEmail);
        toast('Password reset email sent', 'success', 'Check your inbox for reset instructions.');
        switchMode('login');
      } else if (mode === 'login') {
        await signInWithEmail(cleanEmail, password);
        toast('Welcome back', 'success');
        onSuccess();
      } else {
        if (!fullName.trim()) {
          setErrorMsg('Please enter your name or company name.');
          setBusy(false);
          return;
        }
        await registerWithEmail(cleanEmail, password, fullName.trim(), role);
        toast(
          'Account created',
          'success',
          railwayAvailable
            ? 'Complete your profile below to enter your dashboard.'
            : 'Please verify your email address via the verification link sent to you.'
        );
        onSuccess();
      }
    } catch (err) {
      const parsed = parseEmailAuthError(err);
      setProviderDisabled(parsed.isProviderDisabled);
      setErrorMsg(parsed.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-xs p-4 overflow-y-auto">
      <div className="w-full max-w-md rounded-2xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0F172A] p-6 sm:p-7 shadow-2xl relative">
        <button
          onClick={onClose}
          className="absolute top-4 right-4 p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          aria-label="Close modal"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="mb-5">
          <p className="text-xs font-medium text-blue-600 dark:text-blue-400">ClientHunt AI Account</p>
          <h2 className="mt-1 text-2xl font-bold text-slate-950 dark:text-white">
            {mode === 'login' ? 'Sign In' : mode === 'register' ? 'Create Your Account' : 'Reset Password'}
          </h2>
        </div>

        {mode === 'register' && (
          <div className="mb-5">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-2">
              I am joining as
            </label>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setRole('freelancer')}
                className={`flex flex-col items-start gap-1 p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                  role === 'freelancer'
                    ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                    : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                }`}
              >
                <UserCheck className="w-4 h-4 shrink-0" />
                <div>
                  <p className="text-xs font-bold">Freelancer</p>
                  <p className="text-[11px] opacity-80 leading-tight">Leads &amp; jobs</p>
                </div>
              </button>
              <button
                type="button"
                onClick={() => setRole('student')}
                className={`flex flex-col items-start gap-1 p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                  role === 'student'
                    ? 'border-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                    : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                }`}
              >
                <GraduationCap className="w-4 h-4 shrink-0" />
                <div>
                  <p className="text-xs font-bold">Student</p>
                  <p className="text-[11px] opacity-80 leading-tight">Scholarships</p>
                </div>
              </button>
              <button
                type="button"
                onClick={() => setRole('business')}
                className={`flex flex-col items-start gap-1 p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                  role === 'business'
                    ? 'border-violet-600 bg-violet-50/70 dark:bg-violet-950/40 text-violet-700 dark:text-violet-300'
                    : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                }`}
              >
                <Briefcase className="w-4 h-4 shrink-0" />
                <div>
                  <p className="text-xs font-bold">Business</p>
                  <p className="text-[11px] opacity-80 leading-tight">Hire talent</p>
                </div>
              </button>
            </div>
          </div>
        )}

        {mode !== 'forgot' && (
          <>
            <button
              type="button"
              disabled={busy}
              onClick={handleGoogle}
              className="w-full py-2.5 px-4 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070C17] hover:bg-slate-50 dark:hover:bg-slate-800 text-sm font-semibold text-slate-900 dark:text-white flex items-center justify-center gap-2.5 transition-colors cursor-pointer disabled:opacity-60"
            >
              <ShieldCheck className="w-4 h-4 text-blue-600" />
              Continue with Google
            </button>
            <div className="my-4 flex items-center gap-3">
              <div className="flex-1 h-px bg-slate-200 dark:bg-slate-800" />
              <span className="text-xs text-slate-400">or email</span>
              <div className="flex-1 h-px bg-slate-200 dark:bg-slate-800" />
            </div>
          </>
        )}

        {errorMsg && (
          <div className="mb-4 p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300 leading-relaxed space-y-2">
            <p>{errorMsg}</p>
            {providerDisabled && (
              <button
                type="button"
                disabled={busy}
                onClick={handleGoogle}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                Continue with Google instead
              </button>
            )}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {mode === 'register' && (
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {role === 'business' ? 'Company / Contact Name *' : 'Full Name *'}
              </label>
              <input
                type="text"
                required
                autoComplete="name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder={role === 'business' ? 'e.g. Jaipur Craft Studio' : 'e.g. Aarav Sharma'}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm text-slate-900 dark:text-white"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Email Address *
            </label>
            <input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@domain.com"
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm text-slate-900 dark:text-white"
            />
          </div>

          {mode !== 'forgot' && (
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Password *
              </label>
              <input
                type="password"
                required
                minLength={6}
                autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 6 characters"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm text-slate-900 dark:text-white"
              />
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full py-2.5 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold transition-colors cursor-pointer disabled:opacity-60 flex items-center justify-center gap-2"
          >
            <Mail className="w-4 h-4" />
            {busy
              ? 'Processing...'
              : mode === 'login'
                ? 'Sign In'
                : mode === 'register'
                  ? 'Create Account'
                  : 'Send Reset Link'}
          </button>
        </form>

        <div className="mt-5 pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
          {mode === 'login' && (
            <>
              <button type="button" onClick={() => switchMode('forgot')} className="hover:text-blue-600 cursor-pointer">
                Forgot password?
              </button>
              <button type="button" onClick={() => switchMode('register')} className="font-semibold text-blue-600 dark:text-blue-400 cursor-pointer">
                Need an account? Register
              </button>
            </>
          )}
          {mode === 'register' && (
            <button type="button" onClick={() => switchMode('login')} className="font-semibold text-blue-600 dark:text-blue-400 cursor-pointer">
              Already have an account? Sign In
            </button>
          )}
          {mode === 'forgot' && (
            <button type="button" onClick={() => switchMode('login')} className="font-semibold text-blue-600 dark:text-blue-400 cursor-pointer">
              Back to Sign In
            </button>
          )}
        </div>

        {onOpenAdmin && (
          <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
            <span>Platform administrator?</span>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenAdmin();
              }}
              className="font-semibold text-violet-600 dark:text-violet-400 hover:underline cursor-pointer"
            >
              Open Admin Login
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export function OnboardingView() {
  const {
    firebaseUser,
    emailVerified,
    account,
    completeOnboarding,
    resendVerificationEmail,
    refreshEmailVerification,
    signOut,
  } = useAuth();
  const { toast } = useToast();

  const initialRole = (): OnboardingRole => {
    if (account?.role === 'business' || account?.role === 'student' || account?.role === 'freelancer') {
      return account.role;
    }
    try {
      const stored = window.localStorage.getItem('ch_pending_onboarding_role');
      if (stored === 'business' || stored === 'student' || stored === 'freelancer') {
        return stored;
      }
    } catch {
      // ignore
    }
    return 'freelancer';
  };

  const initialDisplayName = () => {
    if (firebaseUser?.displayName) return firebaseUser.displayName;
    try {
      return window.localStorage.getItem('ch_pending_onboarding_name') || '';
    } catch {
      return '';
    }
  };

  const [role, setRole] = useState<OnboardingRole>(initialRole);
  const [fullName, setFullName] = useState(initialDisplayName);
  const [checkingVerification, setCheckingVerification] = useState(false);
  const [headline, setHeadline] = useState('');
  const [skillsText, setSkillsText] = useState('Social Media, Video Editing, Content Strategy');
  const [servicesText, setServicesText] = useState('Social Media Management, Video Editing');
  const [experienceLevel, setExperienceLevel] = useState<'Beginner' | 'Intermediate' | 'Senior' | 'Agency'>('Intermediate');
  const [companyName, setCompanyName] = useState(() =>
    initialRole() === 'business' ? initialDisplayName() : ''
  );
  const [industry, setIndustry] = useState('Hospitality & Restaurants');
  const [size, setSize] = useState<'Solo' | '2-10' | '11-50' | '51-200' | '200+'>('2-10');
  const [country, setCountry] = useState('India');
  const [state, setState] = useState('Rajasthan');
  const [city, setCity] = useState('Jaipur');
  const [workPreference, setWorkPreference] = useState<'Remote' | 'On-site' | 'Hybrid' | 'Any'>('Remote');
  const [minBudget, setMinBudget] = useState('10000');
  const [description, setDescription] = useState('');
  const [website, setWebsite] = useState('');

  // Student fields
  const [educationLevel, setEducationLevel] = useState<
    'High School' | 'Diploma / Vocational' | 'Undergraduate' | 'Postgraduate' | 'PhD / Doctoral' | 'Postdoctoral'
  >('Postgraduate');
  const [degree, setDegree] = useState('MCA');
  const [course, setCourse] = useState('Computer Science & Applications');
  const [specialization, setSpecialization] = useState('Cybersecurity');
  const [institution, setInstitution] = useState('');
  const [academicScore, setAcademicScore] = useState('8.4 CGPA');
  const [graduationYear, setGraduationYear] = useState('2027');
  const [incomeRange, setIncomeRange] = useState('Below ₹5 Lakh / year');
  const [preferredFunding, setPreferredFunding] = useState<'Any' | 'Full Funding' | 'Partial Funding'>('Any');
  const [interestsText, setInterestsText] = useState('Government, Merit-based, Cybersecurity, International');
  const [saving, setSaving] = useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await completeOnboarding(role, {
        fullName,
        headline,
        skills: skillsText.split(',').map((s) => s.trim()).filter(Boolean),
        services: servicesText.split(',').map((s) => s.trim()).filter(Boolean),
        experienceLevel,
        companyName,
        industry,
        size,
        country,
        state,
        city,
        workPreference,
        minBudget: Number(minBudget) || 5000,
        description,
        website,
        educationLevel,
        degree,
        course,
        specialization,
        institution,
        academicScore,
        graduationYear,
        incomeRange,
        preferredFunding,
        interests: interestsText.split(',').map((s) => s.trim()).filter(Boolean),
      });
      toast('Profile setup complete!', 'success');
    } catch (err) {
      toast('Could not save profile', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    if (!firebaseUser || emailVerified) return;
    const handleFocusCheck = async () => {
      try {
        const verified = await refreshEmailVerification();
        if (verified) {
          toast('Email verified!', 'success', 'You can now save your profile.');
        }
      } catch {
        // ignore background check failure
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void handleFocusCheck();
      }
    };
    window.addEventListener('focus', handleFocusCheck);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', handleFocusCheck);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [firebaseUser, emailVerified, refreshEmailVerification, toast]);

  return (
    <div className="min-h-screen bg-[#F8FAFC] dark:bg-[#060A13] ch-hero-ambient flex items-center justify-center p-4 sm:p-8">
      <div className="max-w-2xl w-full rounded-2xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#0F172A] p-6 sm:p-8 shadow-xl">
        <div className="flex items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
          <div>
            <p className="text-xs font-medium text-blue-600 dark:text-blue-400">Role-Based Onboarding</p>
            <h1 className="text-2xl font-bold text-slate-950 dark:text-white mt-0.5">
              Complete Your ClientHunt AI Profile
            </h1>
          </div>
          <button onClick={signOut} className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer">
            Sign Out
          </button>
        </div>

        {firebaseUser && !emailVerified && (
          <div className="mt-4 p-4 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-amber-800 dark:text-amber-200 flex-1 min-w-[200px]">
              Your email ({firebaseUser.email}) is not verified yet. Open the verification link in your inbox, then click <strong>I&apos;ve Verified</strong>.
            </p>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={checkingVerification}
                onClick={async () => {
                  setCheckingVerification(true);
                  try {
                    const verified = await refreshEmailVerification();
                    if (verified) {
                      toast('Email verified!', 'success', 'You can now save your profile.');
                    } else {
                      toast('Not verified yet', 'info', 'Please click the link in your inbox first, then check again.');
                    }
                  } catch (err) {
                    toast('Could not verify status', 'error', err instanceof Error ? err.message : undefined);
                  } finally {
                    setCheckingVerification(false);
                  }
                }}
                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium cursor-pointer inline-flex items-center gap-1.5 disabled:opacity-60"
              >
                {checkingVerification ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                )}
                I&apos;ve Verified
              </button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await resendVerificationEmail();
                    toast('Verification email sent', 'info');
                  } catch (err) {
                    toast('Could not send email', 'error', err instanceof Error ? err.message : undefined);
                  }
                }}
                className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium cursor-pointer"
              >
                Resend Link
              </button>
            </div>
          </div>
        )}

        <form onSubmit={handleSave} className="mt-6 space-y-5">
          {!account && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <button
                type="button"
                onClick={() => setRole('freelancer')}
                className={`p-3.5 rounded-xl border text-left cursor-pointer ${
                  role === 'freelancer'
                    ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <p className="text-sm font-bold">Freelancer</p>
                <p className="text-xs opacity-80 mt-0.5">Find business leads, remote jobs &amp; pitches</p>
              </button>
              <button
                type="button"
                onClick={() => setRole('student')}
                className={`p-3.5 rounded-xl border text-left cursor-pointer ${
                  role === 'student'
                    ? 'border-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <p className="text-sm font-bold">Student</p>
                <p className="text-xs opacity-80 mt-0.5">Discover verified scholarships &amp; track deadlines</p>
              </button>
              <button
                type="button"
                onClick={() => setRole('business')}
                className={`p-3.5 rounded-xl border text-left cursor-pointer ${
                  role === 'business'
                    ? 'border-violet-600 bg-violet-50/70 dark:bg-violet-950/40 text-violet-700 dark:text-violet-300'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <p className="text-sm font-bold">Business</p>
                <p className="text-xs opacity-80 mt-0.5">Post projects, shortlist &amp; hire freelancers</p>
              </button>
            </div>
          )}

          {role === 'student' ? (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium mb-1">Full Name *</label>
                  <input
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Education Level *</label>
                  <select
                    value={educationLevel}
                    onChange={(e) => setEducationLevel(e.target.value as any)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm"
                  >
                    <option value="High School">High School</option>
                    <option value="Diploma / Vocational">Diploma / Vocational</option>
                    <option value="Undergraduate">Undergraduate</option>
                    <option value="Postgraduate">Postgraduate</option>
                    <option value="PhD / Doctoral">PhD / Doctoral</option>
                    <option value="Postdoctoral">Postdoctoral</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Degree *</label>
                  <input
                    required
                    value={degree}
                    onChange={(e) => setDegree(e.target.value)}
                    placeholder="e.g. B.Tech, MCA, M.Sc"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Course / Field *</label>
                  <input
                    required
                    value={course}
                    onChange={(e) => setCourse(e.target.value)}
                    placeholder="e.g. Computer Science"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Specialization</label>
                  <input
                    value={specialization}
                    onChange={(e) => setSpecialization(e.target.value)}
                    placeholder="e.g. Cybersecurity, AI"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium mb-1">College / University *</label>
                  <input
                    required
                    value={institution}
                    onChange={(e) => setInstitution(e.target.value)}
                    placeholder="e.g. MNIT Jaipur"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">GPA / Marks</label>
                    <input
                      value={academicScore}
                      onChange={(e) => setAcademicScore(e.target.value)}
                      placeholder="e.g. 8.5 CGPA"
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Graduation Year</label>
                    <input
                      value={graduationYear}
                      onChange={(e) => setGraduationYear(e.target.value)}
                      placeholder="2027"
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm font-mono tabular-nums"
                    />
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Country *</label>
                  <input required value={country} onChange={(e) => setCountry(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">State</label>
                  <input value={state} onChange={(e) => setState(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">City</label>
                  <input value={city} onChange={(e) => setCity(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Funding Preference</label>
                  <select
                    value={preferredFunding}
                    onChange={(e) => setPreferredFunding(e.target.value as any)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm"
                  >
                    <option value="Any">Any</option>
                    <option value="Full Funding">Full Funding</option>
                    <option value="Partial Funding">Partial Funding</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium mb-1">Income Range (Optional)</label>
                  <select
                    value={incomeRange}
                    onChange={(e) => setIncomeRange(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm"
                  >
                    <option value="Prefer not to say">Prefer not to say</option>
                    <option value="Below ₹2.5 Lakh / year">Below ₹2.5 Lakh / year</option>
                    <option value="Below ₹5 Lakh / year">Below ₹5 Lakh / year</option>
                    <option value="₹5 Lakh – ₹8 Lakh / year">₹5 Lakh – ₹8 Lakh / year</option>
                    <option value="₹8 Lakh – ₹15 Lakh / year">₹8 Lakh – ₹15 Lakh / year</option>
                    <option value="Above ₹15 Lakh / year">Above ₹15 Lakh / year</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Scholarship Interests (comma-separated)</label>
                  <input
                    value={interestsText}
                    onChange={(e) => setInterestsText(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm"
                  />
                </div>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Privacy notice: ClientHunt AI only stores academic matching attributes and never collects Aadhaar numbers, banking credentials, or private ID documents.
              </p>
            </>
          ) : role === 'freelancer' ? (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium mb-1">Full Name *</label>
                  <input
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Experience Level *</label>
                  <select
                    value={experienceLevel}
                    onChange={(e) => setExperienceLevel(e.target.value as any)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm"
                  >
                    <option value="Beginner">Beginner</option>
                    <option value="Intermediate">Intermediate</option>
                    <option value="Senior">Senior</option>
                    <option value="Agency">Agency</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Professional Headline *</label>
                <input
                  required
                  value={headline}
                  onChange={(e) => setHeadline(e.target.value)}
                  placeholder="e.g. Short-Form Video Editor & Social Media Strategist for Hospitality Brands"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium mb-1">Services Offered (comma-separated) *</label>
                  <input
                    required
                    value={servicesText}
                    onChange={(e) => setServicesText(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Skills (comma-separated) *</label>
                  <input
                    required
                    value={skillsText}
                    onChange={(e) => setSkillsText(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Country *</label>
                  <input required value={country} onChange={(e) => setCountry(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">State</label>
                  <input value={state} onChange={(e) => setState(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">City</label>
                  <input value={city} onChange={(e) => setCity(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Min Budget (₹)</label>
                  <input type="number" value={minBudget} onChange={(e) => setMinBudget(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm font-mono tabular-nums" />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Work Preference</label>
                <select
                  value={workPreference}
                  onChange={(e) => setWorkPreference(e.target.value as any)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm"
                >
                  <option value="Remote">Remote</option>
                  <option value="On-site">On-site</option>
                  <option value="Hybrid">Hybrid</option>
                  <option value="Any">Any</option>
                </select>
              </div>
            </>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium mb-1">Company Name *</label>
                  <input
                    required
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                    placeholder="e.g. PinkCity Hospitality Pvt Ltd"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Industry *</label>
                  <input
                    required
                    value={industry}
                    onChange={(e) => setIndustry(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Company Size</label>
                  <select value={size} onChange={(e) => setSize(e.target.value as any)} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm">
                    <option value="Solo">Solo</option>
                    <option value="2-10">2-10</option>
                    <option value="11-50">11-50</option>
                    <option value="51-200">51-200</option>
                    <option value="200+">200+</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Country *</label>
                  <input required value={country} onChange={(e) => setCountry(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">State</label>
                  <input value={state} onChange={(e) => setState(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">City</label>
                  <input value={city} onChange={(e) => setCity(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm" />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Website</label>
                <input value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="https://" className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm" />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Company Description</label>
                <textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm" />
              </div>
            </>
          )}

          <button
            type="submit"
            disabled={saving}
            className="w-full py-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold transition-colors cursor-pointer disabled:opacity-60"
          >
            {saving ? 'Saving Profile...' : 'Save & Enter Dashboard'}
          </button>
        </form>
      </div>
    </div>
  );
}
