import React, { useCallback, useEffect, useState } from 'react';
import {
  Award,
  BarChart3,
  Bell,
  Bookmark,
  Briefcase,
  Building2,
  Calendar,
  ClipboardCheck,
  Compass,
  FileCheck,
  GitCompare,
  Globe,
  GraduationCap,
  Kanban,
  Landmark,
  LayoutDashboard,
  MessageSquare,
  Search,
  Settings,
  Sparkles,
  Target,
  User,
  Wand2,
} from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { ToastProvider } from './context/ToastContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { PublicHeader, type PublicPageRoute } from './components/PublicHeader';
import { PublicPages } from './components/PublicPages';
import { AuthModal, OnboardingView } from './components/AuthModal';
import { DashboardShell, type NavItem } from './components/DashboardShell';
import { DiscoverLeadsView, HiringOpportunitiesView } from './components/FreelancerDiscovery';
import { JobDiscoveryHub } from './components/JobDiscoveryHub';
import { ScholarshipHub, type ScholarshipSection } from './components/ScholarshipHub';
import {
  AiLeadAnalyzerView,
  AiPitchGeneratorView,
  BusinessExplorerView,
} from './components/FreelancerAiTools';
import {
  AccountSettingsView,
  CrmPipelineView,
  FreelancerAnalyticsView,
  FreelancerOverview,
  FreelancerProfileView,
  FreelancerProjectsView,
  MyProposalsView,
  SavedLeadsView,
} from './components/FreelancerWorkspace';
import { MessagingPanel } from './components/MessagingPanel';
import { BusinessDashboard } from './components/BusinessDashboard';
import { AdminDashboard } from './components/AdminDashboard';
import { AdminLoginView } from './components/AdminLoginView';
import { LeadScoutApp } from './leadscout/LeadScoutApp';
import type { BusinessLead } from './types/domain';

function isAdminRouteUrl(): boolean {
  if (typeof window === 'undefined') return false;
  const path = window.location.pathname.replace(/\/+$/, '');
  const hash = window.location.hash.replace(/\/+$/, '');
  return path === '/admin' || hash === '#/admin' || hash === '#admin';
}

function AppRouter() {
  const { firebaseUser, account, isAdmin, loading, needsOnboarding } = useAuth();
  const [surface, setSurface] = useState<'public' | 'dashboard' | 'admin'>(() =>
    isAdminRouteUrl() ? 'admin' : 'public'
  );
  const [publicPage, setPublicPage] = useState<PublicPageRoute>('home');
  const [authModal, setAuthModal] = useState<{
    open: boolean;
    mode: 'login' | 'register';
    role: 'student' | 'freelancer' | 'business';
  }>({ open: false, mode: 'register', role: 'freelancer' });

  const [freelancerTab, setFreelancerTab] = useState('overview');
  const [studentTab, setStudentTab] = useState<ScholarshipSection>('overview');
  const [activeAnalysisLead, setActiveAnalysisLead] = useState<BusinessLead | null>(null);
  const [activePitchTarget, setActivePitchTarget] = useState<{
    name: string;
    context: string;
    service?: string;
  } | null>(null);

  const [adminViewMode, setAdminViewMode] = useState(false);
  const [adminInitialTab, setAdminInitialTab] = useState('overview');

  useEffect(() => {
    const syncFromUrl = () => {
      if (isAdminRouteUrl()) {
        setSurface('admin');
      } else {
        setSurface((prev) => (prev === 'admin' ? 'public' : prev));
      }
    };
    window.addEventListener('popstate', syncFromUrl);
    window.addEventListener('hashchange', syncFromUrl);
    return () => {
      window.removeEventListener('popstate', syncFromUrl);
      window.removeEventListener('hashchange', syncFromUrl);
    };
  }, []);

  const openAdminPortal = useCallback(() => {
    setAuthModal((m) => ({ ...m, open: false }));
    if (typeof window !== 'undefined' && !isAdminRouteUrl()) {
      window.history.pushState(null, '', '/admin');
    }
    setSurface('admin');
  }, []);

  const exitToPublic = useCallback(() => {
    if (typeof window !== 'undefined' && isAdminRouteUrl()) {
      window.history.pushState(null, '', '/');
    }
    setAdminViewMode(false);
    setSurface('public');
  }, []);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] dark:bg-[#060A13]">
        <div className="text-center space-y-3">
          <div className="w-8 h-8 rounded-full border-2 border-blue-600 border-t-transparent animate-spin mx-auto" />
          <p className="text-sm text-slate-600 dark:text-slate-300">Loading ClientHunt AI...</p>
        </div>
      </div>
    );
  }

  // Suspended account safeguard
  if (firebaseUser && account?.status === 'suspended') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] dark:bg-[#060A13] p-6">
        <div className="max-w-md w-full rounded-xl border border-rose-200 dark:border-rose-900 bg-white dark:bg-[#0F172A] p-8 text-center shadow-sm">
          <h1 className="text-xl font-bold text-rose-600">Account Suspended</h1>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
            This account has been suspended by an administrator. Contact support@clienthunt.ai for assistance.
          </p>
        </div>
      </div>
    );
  }

  // Dedicated Admin Portal (/admin): separate login & direct Admin Console without regular onboarding
  if (surface === 'admin') {
    if (firebaseUser && isAdmin) {
      return (
        <AdminDashboard
          initialTab={adminInitialTab}
          onBackToPublic={exitToPublic}
          onExitAdmin={() => {
            if (typeof window !== 'undefined' && isAdminRouteUrl()) {
              window.history.pushState(null, '', '/');
            }
            setAdminViewMode(false);
            setSurface(needsOnboarding ? 'public' : 'dashboard');
          }}
        />
      );
    }
    return (
      <AdminLoginView
        onBackToPublic={exitToPublic}
        onGoToUserDashboard={() => {
          if (typeof window !== 'undefined' && isAdminRouteUrl()) {
            window.history.pushState(null, '', '/');
          }
          setSurface('dashboard');
        }}
      />
    );
  }

  // Role-based onboarding when authenticated without completed profile
  if (firebaseUser && needsOnboarding && surface === 'dashboard') {
    return <OnboardingView />;
  }

  // Admin Console view toggled from user dashboard
  if (firebaseUser && isAdmin && surface === 'dashboard' && adminViewMode) {
    return (
      <AdminDashboard
        initialTab={adminInitialTab}
        onBackToPublic={exitToPublic}
        onExitAdmin={() => setAdminViewMode(false)}
      />
    );
  }

  // Student Scholarship Dashboard (16 grouped navigation items)
  if (firebaseUser && account?.role === 'student' && surface === 'dashboard') {
    const studentNav: NavItem[] = [
      { id: 'overview', label: 'Overview', icon: LayoutDashboard, section: 'Workspace' },
      { id: 'discover', label: 'Discover Scholarships', icon: Search, section: 'Discovery' },
      { id: 'recommended', label: 'Recommended for Me', icon: Sparkles, section: 'Discovery' },
      { id: 'government', label: 'Government', icon: Landmark, section: 'Categories' },
      { id: 'private', label: 'Private', icon: Building2, section: 'Categories' },
      { id: 'international', label: 'International', icon: Globe, section: 'Categories' },
      { id: 'university', label: 'University & Institutes', icon: GraduationCap, section: 'Categories' },
      { id: 'fellowships', label: 'Fellowships & Grants', icon: Award, section: 'Categories' },
      { id: 'saved', label: 'Saved Scholarships', icon: Bookmark, section: 'Tracking & AI' },
      { id: 'applications', label: 'Application Tracker', icon: FileCheck, section: 'Tracking & AI' },
      { id: 'eligibility', label: 'AI Eligibility Checker', icon: ClipboardCheck, section: 'Tracking & AI' },
      { id: 'compare', label: 'Compare', icon: GitCompare, section: 'Tracking & AI' },
      { id: 'calendar', label: 'Deadline Calendar', icon: Calendar, section: 'Tracking & AI' },
      { id: 'profile', label: 'Student Profile', icon: User, section: 'Account' },
      { id: 'notifications', label: 'Notifications', icon: Bell, section: 'Account' },
      { id: 'settings', label: 'Settings', icon: Settings, section: 'Account' },
    ];

    return (
      <DashboardShell
        roleLabel="Student"
        navItems={studentNav}
        activeTab={studentTab}
        onSelectTab={(id) => setStudentTab(id as ScholarshipSection)}
        onBackToPublic={() => setSurface('public')}
        adminToggle={
          isAdmin
            ? {
                inAdminView: false,
                onToggleAdminView: () => {
                  setAdminInitialTab('overview');
                  setAdminViewMode(true);
                },
              }
            : undefined
        }
      >
        <ScholarshipHub
          activeSection={studentTab}
          onSelectSection={setStudentTab}
          onSwitchToAdminProviders={
            isAdmin
              ? () => {
                  setAdminInitialTab('providers');
                  setAdminViewMode(true);
                }
              : undefined
          }
        />
      </DashboardShell>
    );
  }

  // Business Dashboard
  if (firebaseUser && account?.role === 'business' && surface === 'dashboard') {
    return (
      <BusinessDashboard
        onBackToPublic={() => setSurface('public')}
        adminToggle={
          isAdmin
            ? { inAdminView: false, onToggleAdminView: () => setAdminViewMode(true) }
            : undefined
        }
      />
    );
  }

  // Freelancer Dashboard
  if (firebaseUser && surface === 'dashboard') {
    const freelancerNav: NavItem[] = [
      { id: 'overview', label: 'Overview', icon: LayoutDashboard, section: 'Workspace' },
      { id: 'discover', label: 'Business Leads', icon: Search, section: 'Discovery' },
      { id: 'leadscout', label: 'LeadScout Agent', icon: Sparkles, section: 'Discovery' },
      { id: 'jobs', label: 'Job Leads', icon: Briefcase, section: 'Discovery' },
      { id: 'opportunities', label: 'Hiring Posts', icon: Target, section: 'Discovery' },
      { id: 'explorer', label: 'Explorer', icon: Compass, section: 'Discovery' },
      { id: 'analyzer', label: 'AI Analyzer', icon: Sparkles, section: 'AI & Outreach' },
      { id: 'pitch', label: 'AI Pitch Writer', icon: Wand2, section: 'AI & Outreach' },
      { id: 'saved', label: 'Saved Leads', icon: Bookmark, section: 'Pipeline' },
      { id: 'crm', label: 'CRM Pipeline', icon: Kanban, section: 'Pipeline' },
      { id: 'projects', label: 'Projects', icon: FileCheck, section: 'Pipeline' },
      { id: 'proposals', label: 'Proposals', icon: ClipboardCheck, section: 'Pipeline' },
      { id: 'scholarships', label: 'Scholarships', icon: GraduationCap, section: 'More' },
      { id: 'messages', label: 'Messages', icon: MessageSquare, section: 'More' },
      { id: 'analytics', label: 'Analytics', icon: BarChart3, section: 'More' },
      { id: 'profile', label: 'Profile', icon: User, section: 'Account' },
      { id: 'settings', label: 'Settings', icon: Settings, section: 'Account' },
    ];

    return (
      <DashboardShell
        roleLabel="Freelancer"
        navItems={freelancerNav}
        activeTab={freelancerTab}
        onSelectTab={setFreelancerTab}
        onBackToPublic={() => setSurface('public')}
        adminToggle={
          isAdmin
            ? {
                inAdminView: false,
                onToggleAdminView: () => {
                  setAdminInitialTab('overview');
                  setAdminViewMode(true);
                },
              }
            : undefined
        }
      >
        {freelancerTab === 'overview' && (
          <FreelancerOverview
            onGoToDiscover={() => setFreelancerTab('discover')}
            onGoToCrm={() => setFreelancerTab('crm')}
            onGoToProjects={() => setFreelancerTab('projects')}
          />
        )}
        {freelancerTab === 'discover' && (
          <DiscoverLeadsView
            onAnalyzeLead={(lead) => {
              setActiveAnalysisLead(lead);
              setFreelancerTab('analyzer');
            }}
            onPitchLead={(target) => {
              setActivePitchTarget(target);
              setFreelancerTab('pitch');
            }}
            onSwitchToAdminProviders={
              isAdmin
                ? () => {
                    setAdminInitialTab('providers');
                    setAdminViewMode(true);
                  }
                : undefined
            }
          />
        )}
        {freelancerTab === 'leadscout' && <LeadScoutApp embedded />}
        {freelancerTab === 'opportunities' && (
          <HiringOpportunitiesView
            onPitchOpportunity={(target) => {
              setActivePitchTarget(target);
              setFreelancerTab('pitch');
            }}
            onSwitchToAdminProviders={
              isAdmin
                ? () => {
                    setAdminInitialTab('providers');
                    setAdminViewMode(true);
                  }
                : undefined
            }
          />
        )}
        {freelancerTab === 'jobs' && (
          <JobDiscoveryHub
            onSwitchToBusinessLeads={() => setFreelancerTab('discover')}
            onSwitchToAdminProviders={
              isAdmin
                ? () => {
                    setAdminInitialTab('providers');
                    setAdminViewMode(true);
                  }
                : undefined
            }
          />
        )}
        {freelancerTab === 'explorer' && (
          <BusinessExplorerView
            onAnalyzeLead={(lead) => {
              setActiveAnalysisLead(lead);
              setFreelancerTab('analyzer');
            }}
          />
        )}
        {freelancerTab === 'analyzer' && (
          <AiLeadAnalyzerView
            initialLead={activeAnalysisLead}
            onPitchLead={(target) => {
              setActivePitchTarget(target);
              setFreelancerTab('pitch');
            }}
          />
        )}
        {freelancerTab === 'pitch' && <AiPitchGeneratorView initialTarget={activePitchTarget} />}
        {freelancerTab === 'saved' && (
          <SavedLeadsView
            onPitchTarget={(target) => {
              setActivePitchTarget(target);
              setFreelancerTab('pitch');
            }}
          />
        )}
        {freelancerTab === 'crm' && <CrmPipelineView />}
        {freelancerTab === 'projects' && <FreelancerProjectsView />}
        {freelancerTab === 'proposals' && <MyProposalsView />}
        {freelancerTab === 'scholarships' && (
          <ScholarshipHub
            embedded
            onSwitchToAdminProviders={
              isAdmin
                ? () => {
                    setAdminInitialTab('providers');
                    setAdminViewMode(true);
                  }
                : undefined
            }
          />
        )}
        {freelancerTab === 'messages' && <MessagingPanel mode="freelancer" />}
        {freelancerTab === 'analytics' && <FreelancerAnalyticsView />}
        {freelancerTab === 'profile' && <FreelancerProfileView />}
        {freelancerTab === 'settings' && <AccountSettingsView />}
      </DashboardShell>
    );
  }

  // Public Website Pages
  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] dark:bg-[#060A13]">
      <PublicHeader
        currentPage={publicPage}
        onNavigate={setPublicPage}
        onOpenAuth={(mode) => setAuthModal({ open: true, mode, role: 'freelancer' })}
        onEnterDashboard={() => setSurface('dashboard')}
        onOpenAdmin={openAdminPortal}
      />
      <main className="flex-1">
        <PublicPages
          page={publicPage}
          onNavigate={setPublicPage}
          onOpenAuth={(mode, role = 'freelancer') => setAuthModal({ open: true, mode, role })}
          onEnterDashboard={() => setSurface('dashboard')}
          onOpenAdmin={openAdminPortal}
          isSignedIn={Boolean(firebaseUser)}
        />
      </main>
      <AuthModal
        open={authModal.open}
        initialMode={authModal.mode}
        initialRole={authModal.role}
        onClose={() => setAuthModal((m) => ({ ...m, open: false }))}
        onSuccess={() => {
          setAuthModal((m) => ({ ...m, open: false }));
          setSurface('dashboard');
        }}
        onOpenAdmin={openAdminPortal}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <ToastProvider>
          <AuthProvider>
            <AppRouter />
          </AuthProvider>
        </ToastProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
