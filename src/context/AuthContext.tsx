import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as firebaseSignOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  auth,
  BOOTSTRAPPED_ADMIN_EMAILS,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import { apiFetch, publicFetch } from '../lib/apiClient';
import { getRailwayToken, setRailwayToken } from '../lib/sessionToken';
import type {
  BusinessProfile,
  FreelancerProfile,
  StudentProfile,
  UserAccount,
  UserRole,
} from '../types/domain';

type OnboardingRole = 'student' | 'freelancer' | 'business';

interface AuthContextValue {
  firebaseUser: User | null;
  account: UserAccount | null;
  freelancerProfile: FreelancerProfile | null;
  businessProfile: BusinessProfile | null;
  studentProfile: StudentProfile | null;
  isAdmin: boolean;
  emailVerified: boolean;
  railwayAvailable: boolean;
  authBackend: 'firebase' | 'railway' | null;
  loading: boolean;
  needsOnboarding: boolean;
  signInWithGoogle: (preferredRole?: OnboardingRole) => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  registerWithEmail: (
    email: string,
    password: string,
    fullName: string,
    role: OnboardingRole
  ) => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  resendVerificationEmail: () => Promise<void>;
  refreshEmailVerification: () => Promise<boolean>;
  completeOnboarding: (role: OnboardingRole, details: any) => Promise<void>;
  refreshProfiles: () => Promise<void>;
  signOut: () => Promise<void>;
  getIdToken: () => Promise<string | null>;
  deleteMyAccountData: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  firebaseUser: null,
  account: null,
  freelancerProfile: null,
  businessProfile: null,
  studentProfile: null,
  isAdmin: false,
  emailVerified: false,
  railwayAvailable: false,
  authBackend: null,
  loading: true,
  needsOnboarding: false,
  signInWithGoogle: async () => {},
  signInWithEmail: async () => {},
  registerWithEmail: async () => {},
  resetPassword: async () => {},
  resendVerificationEmail: async () => {},
  refreshEmailVerification: async () => false,
  completeOnboarding: async () => {},
  refreshProfiles: async () => {},
  signOut: async () => {},
  getIdToken: async () => null,
  deleteMyAccountData: async () => {},
});

const PENDING_ROLE_STORAGE_KEY = 'ch_pending_onboarding_role';
const PENDING_NAME_STORAGE_KEY = 'ch_pending_onboarding_name';

function readStoredPendingRole(): OnboardingRole | null {
  try {
    const val = window.localStorage.getItem(PENDING_ROLE_STORAGE_KEY);
    if (val === 'student' || val === 'freelancer' || val === 'business') return val;
  } catch {
    // ignore storage errors
  }
  return null;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [account, setAccount] = useState<UserAccount | null>(null);
  const [freelancerProfile, setFreelancerProfile] = useState<FreelancerProfile | null>(null);
  const [businessProfile, setBusinessProfile] = useState<BusinessProfile | null>(null);
  const [studentProfile, setStudentProfile] = useState<StudentProfile | null>(null);
  const [isAdminDoc, setIsAdminDoc] = useState(false);
  const [emailVerified, setEmailVerified] = useState(false);
  const [railwayAvailable, setRailwayAvailable] = useState(false);
  const [authBackend, setAuthBackend] = useState<'firebase' | 'railway' | null>(null);
  const [loading, setLoading] = useState(true);
  const [pendingRole, setPendingRoleState] = useState<OnboardingRole | null>(() => readStoredPendingRole());

  useEffect(() => {
    let active = true;
    publicFetch<{ railwayConfigured?: boolean }>('/api/auth/providers')
      .then((res) => {
        if (active) setRailwayAvailable(Boolean(res?.railwayConfigured));
      })
      .catch(() => {
        if (active) setRailwayAvailable(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const setPendingRole = useCallback((nextRole: OnboardingRole | null) => {
    setPendingRoleState(nextRole);
    try {
      if (nextRole) {
        window.localStorage.setItem(PENDING_ROLE_STORAGE_KEY, nextRole);
      } else {
        window.localStorage.removeItem(PENDING_ROLE_STORAGE_KEY);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const applyRailwaySession = useCallback(
    (payload: {
      token?: string;
      user: { uid: string; email: string; displayName: string; photoURL?: string; emailVerified?: boolean };
      account: UserAccount | null;
      freelancerProfile?: FreelancerProfile | null;
      businessProfile?: BusinessProfile | null;
      studentProfile?: StudentProfile | null;
    }) => {
      if (payload.token) {
        setRailwayToken(payload.token);
      }
      const pseudoUser = {
        uid: payload.user.uid,
        email: payload.user.email,
        displayName: payload.user.displayName,
        photoURL: payload.user.photoURL || '',
        emailVerified: true,
        isAnonymous: false,
        getIdToken: async () => getRailwayToken() || '',
        reload: async () => {},
      } as unknown as User;
      setAuthBackend('railway');
      setFirebaseUser(pseudoUser);
      setAccount(payload.account);
      setFreelancerProfile(payload.freelancerProfile ?? null);
      setBusinessProfile(payload.businessProfile ?? null);
      setStudentProfile(payload.studentProfile ?? null);
      setEmailVerified(true);
      setIsAdminDoc(
        BOOTSTRAPPED_ADMIN_EMAILS.has((payload.user.email || '').toLowerCase()) ||
          payload.account?.role === 'admin'
      );
      setLoading(false);
    },
    []
  );

  const loadUserContext = useCallback(async (user: User | null) => {
    if (!user) {
      if (getRailwayToken()) {
        setLoading(false);
        return;
      }
      setAuthBackend(null);
      setAccount(null);
      setFreelancerProfile(null);
      setBusinessProfile(null);
      setStudentProfile(null);
      setIsAdminDoc(false);
      setEmailVerified(false);
      setLoading(false);
      return;
    }
    setAuthBackend('firebase');
    setEmailVerified(Boolean(user.emailVerified));

    try {
      const userPath = `users/${user.uid}`;
      const userSnap = await getDoc(doc(db, 'users', user.uid));
      let acc: UserAccount | null = userSnap.exists()
        ? (userSnap.data() as UserAccount)
        : null;

      // Check trusted /admins/{uid} doc
      let adminFlag =
        user.emailVerified &&
        BOOTSTRAPPED_ADMIN_EMAILS.has((user.email || '').toLowerCase());

      if (!adminFlag) {
        try {
          const adminSnap = await getDoc(doc(db, 'admins', user.uid));
          if (adminSnap.exists()) adminFlag = true;
        } catch {
          // Non-admins receive permission-denied or non-existent; safe to ignore
        }
      }
      setIsAdminDoc(adminFlag);

      const activePendingRole = pendingRole || readStoredPendingRole();
      if (!acc && activePendingRole && user.emailVerified) {
        const nowRole: UserRole = activePendingRole;
        let storedPendingName = '';
        try {
          storedPendingName = window.localStorage.getItem(PENDING_NAME_STORAGE_KEY) || '';
        } catch {
          // ignore
        }
        const newAccount: UserAccount = {
          uid: user.uid,
          email: user.email || '',
          displayName:
            user.displayName || storedPendingName || user.email?.split('@')[0] || 'ClientHunt User',
          photoURL: user.photoURL || '',
          role: nowRole,
          status: 'active',
          onboardingCompleted: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        try {
          await setDoc(doc(db, 'users', user.uid), newAccount);
          acc = newAccount;
          setPendingRole(null);
          try {
            window.localStorage.removeItem(PENDING_NAME_STORAGE_KEY);
          } catch {
            // ignore
          }
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, userPath);
        }
      }

      setAccount(acc);

      if (acc) {
        const [fSnap, bSnap, sSnap] = await Promise.all([
          getDoc(doc(db, 'freelancerProfiles', user.uid)),
          getDoc(doc(db, 'businessProfiles', user.uid)),
          getDoc(doc(db, 'studentProfiles', user.uid)),
        ]);
        setFreelancerProfile(fSnap.exists() ? (fSnap.data() as FreelancerProfile) : null);
        setBusinessProfile(bSnap.exists() ? (bSnap.data() as BusinessProfile) : null);
        setStudentProfile(sSnap.exists() ? (sSnap.data() as StudentProfile) : null);
      }
    } catch (err) {
      console.error('Failed loading user context:', err);
    } finally {
      setLoading(false);
    }
  }, [pendingRole]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      if (!user && getRailwayToken()) {
        return;
      }
      if (user) {
        setRailwayToken(null);
      }
      setFirebaseUser(user);
      loadUserContext(user);
    });
    return () => unsub();
  }, [loadUserContext]);

  const signInWithGoogle = async (preferredRole?: OnboardingRole) => {
    setRailwayToken(null);
    if (preferredRole) setPendingRole(preferredRole);
    const cred = await signInWithPopup(auth, googleProvider);
    if (preferredRole && cred.user) {
      const snap = await getDoc(doc(db, 'users', cred.user.uid));
      if (!snap.exists()) {
        const newAccount: UserAccount = {
          uid: cred.user.uid,
          email: cred.user.email || '',
          displayName: cred.user.displayName || 'ClientHunt User',
          photoURL: cred.user.photoURL || '',
          role: preferredRole,
          status: 'active',
          onboardingCompleted: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        await setDoc(doc(db, 'users', cred.user.uid), newAccount);
      }
    }
    await loadUserContext(cred.user);
  };

  const signInWithEmail = async (email: string, password: string) => {
    const cleanEmail = email.trim();
    if (railwayAvailable) {
      const res = await publicFetch<any>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: cleanEmail, password }),
      });
      applyRailwaySession(res);
      return;
    }
    const cred = await signInWithEmailAndPassword(auth, cleanEmail, password);
    try {
      await cred.user.reload();
      await cred.user.getIdToken(true);
    } catch {
      // ignore transient reload failure
    }
    setFirebaseUser(auth.currentUser ?? cred.user);
    await loadUserContext(auth.currentUser ?? cred.user);
  };

  const registerWithEmail = async (
    email: string,
    password: string,
    fullName: string,
    role: OnboardingRole
  ) => {
    const cleanName = fullName.trim();
    const cleanEmail = email.trim();
    if (railwayAvailable) {
      const res = await publicFetch<any>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          email: cleanEmail,
          password,
          fullName: cleanName,
          role,
        }),
      });
      setPendingRole(role);
      applyRailwaySession(res);
      return;
    }

    setPendingRole(role);
    try {
      if (cleanName) {
        window.localStorage.setItem(PENDING_NAME_STORAGE_KEY, cleanName);
      }
    } catch {
      // ignore
    }
    const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
    if (cleanName) {
      try {
        await updateProfile(cred.user, { displayName: cleanName.slice(0, 120) });
      } catch {
        // non-fatal
      }
    }
    try {
      await sendEmailVerification(cred.user);
    } catch {
      // User can resend from OnboardingView if throttled
    }
    setFirebaseUser(auth.currentUser ?? cred.user);
    await loadUserContext(auth.currentUser ?? cred.user);
  };

  const resetPassword = async (email: string) => {
    if (railwayAvailable) {
      await publicFetch('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim() }),
      });
      return;
    }
    await sendPasswordResetEmail(auth, email.trim());
  };

  const resendVerificationEmail = async () => {
    if (getRailwayToken()) return;
    if (auth.currentUser) {
      await sendEmailVerification(auth.currentUser);
    }
  };

  const refreshEmailVerification = useCallback(async (): Promise<boolean> => {
    if (getRailwayToken()) return true;
    const current = auth.currentUser;
    if (!current) return false;
    await current.reload();
    await current.getIdToken(true);
    const refreshed = auth.currentUser ?? current;
    setFirebaseUser(refreshed);
    setEmailVerified(Boolean(refreshed.emailVerified));
    await loadUserContext(refreshed);
    return Boolean(refreshed.emailVerified);
  }, [loadUserContext]);

  const completeOnboarding = async (role: OnboardingRole, details: any) => {
    if (!firebaseUser) throw new Error('Not authenticated');
    if (getRailwayToken()) {
      const res = await apiFetch<any>('/api/auth/onboarding', {
        method: 'POST',
        body: JSON.stringify({ role, details }),
      });
      setPendingRole(null);
      try {
        window.localStorage.removeItem(PENDING_NAME_STORAGE_KEY);
      } catch {
        // ignore
      }
      applyRailwaySession(res);
      return;
    }

    if (!firebaseUser.emailVerified && auth.currentUser) {
      try {
        await auth.currentUser.reload();
        await auth.currentUser.getIdToken(true);
        setFirebaseUser(auth.currentUser);
      } catch {
        // ignore
      }
    }
    const activeUser = auth.currentUser ?? firebaseUser;
    if (!activeUser.emailVerified) {
      throw new Error('Please verify your email address before saving your profile.');
    }

    const userRef = doc(db, 'users', firebaseUser.uid);
    const existingUser = await getDoc(userRef);

    if (!existingUser.exists()) {
      await setDoc(userRef, {
        uid: firebaseUser.uid,
        email: firebaseUser.email || '',
        displayName: String(details.fullName || details.companyName || firebaseUser.displayName || 'User').slice(0, 115),
        photoURL: firebaseUser.photoURL || '',
        role,
        status: 'active',
        onboardingCompleted: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(userRef, {
        displayName: String(details.fullName || details.companyName || existingUser.data().displayName).slice(0, 115),
        onboardingCompleted: true,
        updatedAt: serverTimestamp(),
      });
    }

    if (role === 'freelancer') {
      const fRef = doc(db, 'freelancerProfiles', firebaseUser.uid);
      const fSnap = await getDoc(fRef);
      const baseFreelancer = {
        uid: firebaseUser.uid,
        fullName: String(details.fullName || firebaseUser.displayName || 'Freelancer').slice(0, 115),
        photoURL: (firebaseUser.photoURL || '').slice(0, 490),
        headline: String(details.headline || 'Independent Freelance Specialist').slice(0, 175),
        description: String(details.description || '').slice(0, 2000),
        skills: Array.isArray(details.skills) ? details.skills.slice(0, 24) : ['Social Media', 'Strategy'],
        services: Array.isArray(details.services) ? details.services.slice(0, 16) : ['Social Media Management'],
        experienceLevel: details.experienceLevel || 'Intermediate',
        portfolioLinks: Array.isArray(details.portfolioLinks) ? details.portfolioLinks.slice(0, 10) : [],
        website: String(details.website || '').slice(0, 290),
        country: String(details.country || 'India').slice(0, 75),
        state: String(details.state || 'Rajasthan').slice(0, 75),
        city: String(details.city || 'Jaipur').slice(0, 75),
        workPreference: details.workPreference || 'Remote',
        minBudget: Number(details.minBudget) || 5000,
        preferredIndustries: Array.isArray(details.preferredIndustries) ? details.preferredIndustries.slice(0, 16) : ['Restaurants', 'Startups'],
        updatedAt: serverTimestamp(),
      };
      if (fSnap.exists()) {
        await updateDoc(fRef, baseFreelancer);
      } else {
        await setDoc(fRef, { ...baseFreelancer, createdAt: serverTimestamp() } as FreelancerProfile);
      }
    } else if (role === 'student') {
      const sRef = doc(db, 'studentProfiles', firebaseUser.uid);
      const sSnap = await getDoc(sRef);
      const baseStudent = {
        uid: firebaseUser.uid,
        fullName: String(details.fullName || firebaseUser.displayName || 'Student').trim().slice(0, 115) || 'Student',
        photoURL: (firebaseUser.photoURL || '').slice(0, 490),
        educationLevel: details.educationLevel || 'Undergraduate',
        degree: String(details.degree || 'B.Tech').trim().slice(0, 115) || 'B.Tech',
        course: String(details.course || 'Computer Science').trim().slice(0, 115) || 'Computer Science',
        specialization: String(details.specialization || '').trim().slice(0, 115),
        country: String(details.country || 'India').trim().slice(0, 75) || 'India',
        state: String(details.state || 'Rajasthan').trim().slice(0, 75),
        city: String(details.city || 'Jaipur').trim().slice(0, 75),
        institution: String(details.institution || 'Not specified').trim().slice(0, 175) || 'Not specified',
        academicScore: String(details.academicScore || '').trim().slice(0, 55),
        graduationYear: String(details.graduationYear || '2027').trim().slice(0, 18) || '2027',
        incomeRange: String(details.incomeRange || 'Prefer not to say').trim().slice(0, 75),
        interests: Array.isArray(details.interests) ? details.interests.slice(0, 16) : ['Merit-based', 'Government'],
        preferredFunding: details.preferredFunding || 'Any',
        updatedAt: serverTimestamp(),
      };
      if (sSnap.exists()) {
        await updateDoc(sRef, baseStudent);
      } else {
        await setDoc(sRef, { ...baseStudent, createdAt: serverTimestamp() } as StudentProfile);
      }
    } else {
      const bRef = doc(db, 'businessProfiles', firebaseUser.uid);
      const bSnap = await getDoc(bRef);
      const baseBusiness = {
        uid: firebaseUser.uid,
        companyName: String(details.companyName || 'My Business').slice(0, 135),
        industry: String(details.industry || 'Services').slice(0, 95),
        description: String(details.description || '').slice(0, 2000),
        website: String(details.website || '').slice(0, 290),
        country: String(details.country || 'India').slice(0, 75),
        state: String(details.state || 'Rajasthan').slice(0, 75),
        city: String(details.city || 'Jaipur').slice(0, 75),
        logoURL: (firebaseUser.photoURL || '').slice(0, 490),
        size: details.size || '2-10',
        updatedAt: serverTimestamp(),
      };
      if (bSnap.exists()) {
        await updateDoc(bRef, baseBusiness);
      } else {
        await setDoc(bRef, { ...baseBusiness, createdAt: serverTimestamp() } as BusinessProfile);
      }
    }

    await setDoc(doc(db, 'notificationPreferences', firebaseUser.uid), {
      userId: firebaseUser.uid,
      newApplications: true,
      proposalUpdates: true,
      messages: true,
      followUpReminders: true,
      opportunityAlerts: true,
      updatedAt: serverTimestamp(),
    });

    setPendingRole(null);
    try {
      window.localStorage.removeItem(PENDING_NAME_STORAGE_KEY);
    } catch {
      // ignore
    }
    await loadUserContext(activeUser);
  };

  const refreshProfiles = async () => {
    if (getRailwayToken()) {
      try {
        const res = await apiFetch<any>('/api/auth/me');
        applyRailwaySession(res);
      } catch {
        // ignore
      }
      return;
    }
    await loadUserContext(auth.currentUser);
  };

  const signOut = async () => {
    const hadRailway = Boolean(getRailwayToken());
    setRailwayToken(null);
    setAuthBackend(null);
    if (!hadRailway || auth.currentUser) {
      try {
        await firebaseSignOut(auth);
      } catch {
        // ignore
      }
    }
    setPendingRole(null);
    try {
      window.localStorage.removeItem(PENDING_NAME_STORAGE_KEY);
    } catch {
      // ignore
    }
    setFirebaseUser(null);
    setEmailVerified(false);
    setAccount(null);
    setFreelancerProfile(null);
    setBusinessProfile(null);
    setStudentProfile(null);
    setIsAdminDoc(false);
  };

  const getIdToken = async (): Promise<string | null> => {
    const rw = getRailwayToken();
    if (rw) return rw;
    if (!auth.currentUser) return null;
    return auth.currentUser.getIdToken();
  };

  const deleteMyAccountData = async () => {
    if (!firebaseUser) return;
    if (getRailwayToken()) {
      await apiFetch('/api/auth/account', { method: 'DELETE' });
      await signOut();
      return;
    }
    const uid = firebaseUser.uid;
    const ownerCols = [
      'savedLeads',
      'crmPipelines',
      'crmActivities',
      'pitchDrafts',
      'leads',
      'opportunities',
      'leadAnalyses',
      'savedJobs',
      'jobApplications',
      'jobAlerts',
      'savedScholarships',
      'scholarshipApplications',
      'scholarshipReminders',
    ];
    for (const colName of ownerCols) {
      try {
        const snap = await getDocs(query(collection(db, colName), where('ownerId', '==', uid)));
        for (const d of snap.docs) {
          await deleteDoc(d.ref);
        }
      } catch {
        /* ignore */
      }
    }
    try { await deleteDoc(doc(db, 'freelancerProfiles', uid)); } catch { /* ignore */ }
    try { await deleteDoc(doc(db, 'businessProfiles', uid)); } catch { /* ignore */ }
    try { await deleteDoc(doc(db, 'studentProfiles', uid)); } catch { /* ignore */ }
    try { await deleteDoc(doc(db, 'notificationPreferences', uid)); } catch { /* ignore */ }
    try { await deleteDoc(doc(db, 'users', uid)); } catch { /* ignore */ }
    await firebaseSignOut(auth);
  };

  const isAdmin = isAdminDoc || account?.role === 'admin';
  const needsOnboarding = Boolean(firebaseUser && (!account || !account.onboardingCompleted));

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        account,
        freelancerProfile,
        businessProfile,
        studentProfile,
        isAdmin,
        emailVerified,
        railwayAvailable,
        authBackend,
        loading,
        needsOnboarding,
        signInWithGoogle,
        signInWithEmail,
        registerWithEmail,
        resetPassword,
        resendVerificationEmail,
        refreshEmailVerification,
        completeOnboarding,
        refreshProfiles,
        signOut,
        getIdToken,
        deleteMyAccountData,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
