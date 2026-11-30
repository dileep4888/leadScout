import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Briefcase,
  CheckCircle2,
  Database,
  Download,
  ExternalLink,
  Eye,
  FileWarning,
  FolderKanban,
  GraduationCap,
  KeyRound,
  LayoutDashboard,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Shield,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { apiFetch } from '../lib/apiClient';
import { db } from '../lib/firebase';
import { safeHttpUrl } from '../lib/url';
import type {
  AbuseReport,
  AiTelemetryEntry,
  AuditLog,
  FailedRequestLog,
  JobListing,
  MarketplaceProject,
  ProjectProposal,
  ProjectStatus,
  ProviderHealth,
  ProviderId,
  ScholarshipRecord,
  ScholarshipStatus,
  UserAccount,
  UserRole,
} from '../types/domain';
import { SimpleBarChart } from './Charts';
import { DashboardShell, type NavItem } from './DashboardShell';

function formatTimestamp(val: any): string {
  if (!val) return '—';
  try {
    const date =
      typeof val?.toDate === 'function'
        ? val.toDate()
        : val instanceof Date
          ? val
          : new Date(val);
    if (Number.isNaN(date.getTime())) return '—';
    return date.toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

function csvEscape(v: unknown): string {
  const str = String(v ?? '');
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function AdminDashboard({
  onBackToPublic,
  onExitAdmin,
  initialTab = 'overview',
}: {
  onBackToPublic: () => void;
  onExitAdmin: () => void;
  initialTab?: string;
}) {
  const { firebaseUser } = useAuth();
  const { toast } = useToast();
  const [tab, setTab] = useState(initialTab);

  // Firestore synced collections
  const [users, setUsers] = useState<UserAccount[]>([]);
  const [projects, setProjects] = useState<MarketplaceProject[]>([]);
  const [proposals, setProposals] = useState<ProjectProposal[]>([]);
  const [scholarships, setScholarships] = useState<ScholarshipRecord[]>([]);
  const [jobs, setJobs] = useState<JobListing[]>([]);
  const [reports, setReports] = useState<AbuseReport[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [firestoreLoading, setFirestoreLoading] = useState(true);
  const [listenerError, setListenerError] = useState<string | null>(null);

  // Server telemetry & providers
  const [providers, setProviders] = useState<ProviderHealth[]>([]);
  const [failedLogs, setFailedLogs] = useState<FailedRequestLog[]>([]);
  const [aiTelemetry, setAiTelemetry] = useState<AiTelemetryEntry[]>([]);
  const [cacheEntries, setCacheEntries] = useState(0);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [serverLoading, setServerLoading] = useState(false);
  const [budgetInfo, setBudgetInfo] = useState<{
    dailyEstimatedCreditCap: number;
    totalEstimatedCreditsToday: number;
    capReached: boolean;
  }>({ dailyEstimatedCreditCap: 2500, totalEstimatedCreditsToday: 0, capReached: false });
  const [budgetDraft, setBudgetDraft] = useState('2500');

  // Filters & drafts
  const [userSearch, setUserSearch] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState<'All' | UserRole>('All');
  const [userStatusFilter, setUserStatusFilter] = useState<'All' | 'active' | 'suspended'>('All');
  const [inspectedUser, setInspectedUser] = useState<UserAccount | null>(null);

  const [projectSearch, setProjectSearch] = useState('');
  const [projectStatusFilter, setProjectStatusFilter] = useState<'All' | ProjectStatus>('All');

  const [schFilter, setSchFilter] = useState('All');
  const [schStatusFilter, setSchStatusFilter] = useState<'All' | ScholarshipStatus>('All');
  const [schSearch, setSchSearch] = useState('');

  const [jobSearch, setJobSearch] = useState('');
  const [jobStatusFilter, setJobStatusFilter] = useState<'All' | JobListing['status']>('All');
  const [jobProviderFilter, setJobProviderFilter] = useState<string>('All');

  const [reportFilter, setReportFilter] = useState<'All' | AbuseReport['status']>('All');
  const [reportSearch, setReportSearch] = useState('');

  const [providerRoleFilter, setProviderRoleFilter] = useState<'All' | ProviderHealth['role']>('All');
  const [keyDrafts, setKeyDrafts] = useState<Record<string, string>>({});
  const [quotaDrafts, setQuotaDrafts] = useState<Record<string, string>>({});

  const [monitoringSearch, setMonitoringSearch] = useState('');

  // Busy & inline confirm states (never use window.alert / window.confirm)
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [providerTestResults, setProviderTestResults] = useState<
    Record<string, { ok: boolean; message: string; at: string }>
  >({});

  // Add Scholarship Modal
  const [addSchOpen, setAddSchOpen] = useState(false);
  const [newSch, setNewSch] = useState({
    title: '',
    provider: '',
    category: 'Government' as ScholarshipRecord['category'],
    country: 'India',
    state: 'All India',
    amount: 'Not specified',
    fundingType: 'Stipend / Grant' as ScholarshipRecord['fundingType'],
    deadline: 'Not specified',
    officialApplicationUrl: '',
    sourceType: 'Official Government Portal' as ScholarshipRecord['sourceType'],
    description: '',
  });

  const loadServerProviders = useCallback(async () => {
    setServerLoading(true);
    try {
      const [pRes, aiRes] = await Promise.all([
        apiFetch<{
          providers: ProviderHealth[];
          budget?: {
            dailyEstimatedCreditCap: number;
            totalEstimatedCreditsToday: number;
            capReached: boolean;
          };
          failedLogs?: FailedRequestLog[];
          cacheEntries?: number;
        }>('/api/admin/providers'),
        apiFetch<{ telemetry: AiTelemetryEntry[] }>('/api/admin/ai-telemetry'),
      ]);
      const list = pRes.providers || [];
      setProviders(list);
      setQuotaDrafts((prev) => {
        const next = { ...prev };
        for (const p of list) {
          if (next[p.id] === undefined) {
            next[p.id] = String(p.dailyQuotaLimit);
          }
        }
        return next;
      });
      if (pRes.budget) {
        setBudgetInfo(pRes.budget);
        setBudgetDraft(String(pRes.budget.dailyEstimatedCreditCap));
      }
      setFailedLogs(pRes.failedLogs || []);
      setCacheEntries(pRes.cacheEntries ?? 0);
      setAiTelemetry(aiRes.telemetry || []);
      setLastSyncedAt(new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
    } catch (err) {
      toast('Could not fetch server provider telemetry', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setServerLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    if (!firebaseUser) return;
    setFirestoreLoading(true);
    setListenerError(null);
    let settledCount = 0;
    const markSettled = () => {
      settledCount += 1;
      if (settledCount >= 3) {
        setFirestoreLoading(false);
      }
    };

    const onSnapErr = (path: string) => (err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`Admin Firestore listener error (${path}):`, msg);
      setListenerError((prev) => prev || `Could not sync ${path}: ${msg}`);
      setFirestoreLoading(false);
    };

    const u1 = onSnapshot(
      collection(db, 'users'),
      (s) => {
        setUsers(s.docs.map((d) => d.data() as UserAccount));
        markSettled();
      },
      onSnapErr('users')
    );
    const u2 = onSnapshot(
      collection(db, 'projects'),
      (s) => {
        setProjects(s.docs.map((d) => ({ id: d.id, ...(d.data() as any) })));
        markSettled();
      },
      onSnapErr('projects')
    );
    const u3 = onSnapshot(
      collection(db, 'proposals'),
      (s) => setProposals(s.docs.map((d) => ({ id: d.id, ...(d.data() as any) }))),
      onSnapErr('proposals')
    );
    const u4 = onSnapshot(
      collection(db, 'abuseReports'),
      (s) => {
        setReports(s.docs.map((d) => ({ id: d.id, ...(d.data() as any) })));
        markSettled();
      },
      onSnapErr('abuseReports')
    );
    const u5 = onSnapshot(
      query(collection(db, 'auditLogs'), orderBy('createdAt', 'desc'), limit(60)),
      (s) => setAuditLogs(s.docs.map((d) => ({ id: d.id, ...(d.data() as any) }))),
      onSnapErr('auditLogs')
    );
    const u6 = onSnapshot(
      collection(db, 'scholarships'),
      (s) => setScholarships(s.docs.map((d) => ({ id: d.id, ...(d.data() as any) }))),
      onSnapErr('scholarships')
    );
    const u7 = onSnapshot(
      collection(db, 'jobs'),
      (s) => setJobs(s.docs.map((d) => ({ id: d.id, ...(d.data() as any) }))),
      onSnapErr('jobs')
    );

    loadServerProviders();
    return () => {
      u1();
      u2();
      u3();
      u4();
      u5();
      u6();
      u7();
    };
  }, [firebaseUser, loadServerProviders]);

  const logAdminAction = async (action: string, targetType: string, targetId: string, details: string) => {
    if (!firebaseUser) return;
    try {
      await addDoc(collection(db, 'auditLogs'), {
        actorId: firebaseUser.uid,
        actorEmail: firebaseUser.email || '',
        action: action.slice(0, 115),
        targetType: targetType.slice(0, 75),
        targetId: targetId.slice(0, 125) || 'system',
        details: details.slice(0, 950),
        createdAt: serverTimestamp(),
      });
    } catch (err) {
      console.warn('Audit log write skipped:', err);
    }
  };

  // --- User Actions ---
  const toggleUserStatus = async (u: UserAccount) => {
    if (firebaseUser && u.uid === firebaseUser.uid) {
      toast('You cannot suspend your own administrator session', 'error');
      return;
    }
    const nextStatus = u.status === 'active' ? 'suspended' : 'active';
    setBusyKey(`user_status:${u.uid}`);
    try {
      await updateDoc(doc(db, 'users', u.uid), {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
      await logAdminAction(`user_${nextStatus}`, 'user', u.uid, `Set ${u.email} status to ${nextStatus}`);
      setInspectedUser((prev) => (prev?.uid === u.uid ? { ...prev, status: nextStatus } : prev));
      toast(`${u.displayName || u.email} marked ${nextStatus}`, 'success');
    } catch (err) {
      toast('Could not update account status', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyKey(null);
    }
  };

  const changeUserRole = async (u: UserAccount, nextRole: UserRole) => {
    if (nextRole === u.role) return;
    if (firebaseUser && u.uid === firebaseUser.uid && nextRole !== 'admin') {
      toast('You cannot demote your own current admin account', 'error');
      return;
    }
    setBusyKey(`user_role:${u.uid}`);
    try {
      await updateDoc(doc(db, 'users', u.uid), {
        role: nextRole,
        updatedAt: serverTimestamp(),
      });
      await logAdminAction('user_role_changed', 'user', u.uid, `Changed ${u.email} role from ${u.role} to ${nextRole}`);
      setInspectedUser((prev) => (prev?.uid === u.uid ? { ...prev, role: nextRole } : prev));
      toast(`Updated role for ${u.displayName || u.email} to ${nextRole}`, 'success');
    } catch (err) {
      toast('Could not update user role', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyKey(null);
    }
  };

  const exportUsersCsv = () => {
    const headers = ['uid', 'displayName', 'email', 'role', 'status', 'onboardingCompleted'];
    const rows = filteredUsers.map((u) =>
      [u.uid, u.displayName, u.email, u.role, u.status, u.onboardingCompleted].map(csvEscape).join(',')
    );
    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `clienthunt-users-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast(`Exported ${filteredUsers.length} user records`, 'success');
  };

  // --- Project Actions ---
  const handleUpdateProjectStatus = async (project: MarketplaceProject, nextStatus: ProjectStatus) => {
    if (project.status === nextStatus) return;
    setBusyKey(`project:${project.id}`);
    try {
      await updateDoc(doc(db, 'projects', project.id), {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
      await logAdminAction('project_status_updated', 'project', project.id, `${project.title} -> ${nextStatus}`);
      toast(`Project "${project.title}" set to ${nextStatus}`, 'success');
    } catch (err) {
      toast('Failed to update project status', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteProject = async (project: MarketplaceProject) => {
    setBusyKey(`project_del:${project.id}`);
    try {
      await deleteDoc(doc(db, 'projects', project.id));
      await logAdminAction('project_deleted', 'project', project.id, `Deleted project "${project.title}" (${project.companyName})`);
      setConfirmDeleteId(null);
      toast('Project removed from marketplace', 'success');
    } catch (err) {
      toast('Failed to delete project', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyKey(null);
    }
  };

  // --- Scholarship Actions ---
  const handleUpdateScholarship = async (
    sch: ScholarshipRecord,
    patch: Partial<Pick<ScholarshipRecord, 'sourceVerificationStatus' | 'status' | 'sourceType' | 'lastVerifiedAt' | 'verifiedFacts'>>,
    actionName: string
  ) => {
    setBusyKey(`sch:${sch.id}`);
    try {
      await updateDoc(doc(db, 'scholarships', sch.id), {
        ...patch,
        updatedAt: serverTimestamp(),
      });
      await logAdminAction(actionName, 'scholarship', sch.id, sch.title);
      toast(`Scholarship updated (${actionName.replace(/_/g, ' ')})`, 'success');
    } catch (err) {
      toast('Scholarship update failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyKey(null);
    }
  };

  const handleRecheckScholarshipSource = async (sch: ScholarshipRecord) => {
    const url = sch.officialApplicationUrl || sch.sourceUrl;
    if (!url) {
      toast('No URL on record to verify', 'error');
      return;
    }
    setBusyKey(`sch_recheck:${sch.id}`);
    try {
      const res = await apiFetch<{
        ok: boolean;
        sourceType: ScholarshipRecord['sourceType'];
        verificationStatus: ScholarshipRecord['sourceVerificationStatus'];
        lastVerifiedAt?: string;
        error?: string;
      }>('/api/scholarships/verify-source', {
        method: 'POST',
        body: JSON.stringify({ url }),
      });
      await handleUpdateScholarship(
        sch,
        {
          sourceType: res.sourceType,
          sourceVerificationStatus: res.verificationStatus,
          lastVerifiedAt: res.lastVerifiedAt || new Date().toISOString(),
        },
        res.ok ? 'scholarship_recheck_verified' : 'scholarship_recheck_warning'
      );
    } catch (err) {
      toast('Source recheck failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteScholarship = async (sch: ScholarshipRecord) => {
    setBusyKey(`sch_del:${sch.id}`);
    try {
      await deleteDoc(doc(db, 'scholarships', sch.id));
      await logAdminAction('scholarship_deleted', 'scholarship', sch.id, sch.title);
      setConfirmDeleteId(null);
      toast('Scholarship deleted', 'success');
    } catch (err) {
      toast('Could not delete scholarship', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyKey(null);
    }
  };

  const handleCreateVerifiedScholarship = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !newSch.title.trim() || !newSch.officialApplicationUrl.trim()) return;
    const validHref = safeHttpUrl(newSch.officialApplicationUrl.trim());
    if (!validHref) {
      toast('Enter a valid http:// or https:// application URL', 'error');
      return;
    }
    setBusyKey('sch_create');
    try {
      const docRef = await addDoc(collection(db, 'scholarships'), {
        ownerId: firebaseUser.uid,
        title: newSch.title.trim().slice(0, 235),
        provider: (newSch.provider.trim() || 'Official Provider').slice(0, 175),
        description: newSch.description.trim().slice(0, 3900),
        category: newSch.category,
        country: newSch.country.trim().slice(0, 75) || 'India',
        state: newSch.state.trim().slice(0, 75) || 'All India',
        amount: newSch.amount.trim().slice(0, 115) || 'Not specified',
        currency: 'INR',
        fundingType: newSch.fundingType,
        deadline: newSch.deadline.trim().slice(0, 75) || 'Not specified',
        officialApplicationUrl: validHref.slice(0, 590),
        sourceUrl: validHref.slice(0, 590),
        sourceType: newSch.sourceType,
        sourceVerificationStatus: 'Verified',
        lastVerifiedAt: new Date().toISOString(),
        status: 'Open',
        isDemo: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await logAdminAction('scholarship_created', 'scholarship', docRef.id, newSch.title);
      toast('Verified scholarship added to directory', 'success');
      setAddSchOpen(false);
      setNewSch({
        title: '',
        provider: '',
        category: 'Government',
        country: 'India',
        state: 'All India',
        amount: 'Not specified',
        fundingType: 'Stipend / Grant',
        deadline: 'Not specified',
        officialApplicationUrl: '',
        sourceType: 'Official Government Portal',
        description: '',
      });
    } catch (err) {
      toast('Failed to save scholarship', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyKey(null);
    }
  };

  // --- Job Actions ---
  const handleUpdateJobStatus = async (job: JobListing, status: JobListing['status'], actionName: string) => {
    setBusyKey(`job:${job.id}`);
    try {
      await updateDoc(doc(db, 'jobs', job.id), {
        status,
        updatedAt: serverTimestamp(),
      });
      await logAdminAction(actionName, 'job', job.id, `${job.title} -> ${status}`);
      toast(`Job status set to ${status}`, 'success');
    } catch (err) {
      toast('Job update failed', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteJob = async (job: JobListing) => {
    setBusyKey(`job_del:${job.id}`);
    try {
      await deleteDoc(doc(db, 'jobs', job.id));
      await logAdminAction('job_deleted', 'job', job.id, `${job.title} (${job.company})`);
      setConfirmDeleteId(null);
      toast('Job listing deleted', 'success');
    } catch (err) {
      toast('Could not delete job listing', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyKey(null);
    }
  };

  // --- Provider & Server Actions ---
  const updateProvider = async (
    id: ProviderId,
    payload: { enabled?: boolean; apiKey?: string; clearApiKey?: boolean; dailyQuotaLimit?: number }
  ) => {
    if (typeof payload.apiKey === 'string' && !payload.apiKey.trim()) {
      toast('Please paste a valid API key before clicking Save Key', 'error');
      return;
    }
    if (payload.dailyQuotaLimit !== undefined) {
      if (!Number.isFinite(payload.dailyQuotaLimit) || payload.dailyQuotaLimit < 1 || payload.dailyQuotaLimit > 10000) {
        toast('Daily quota limit must be between 1 and 10,000', 'error');
        return;
      }
    }
    setBusyKey(`provider:${id}`);
    try {
      const res = await apiFetch<{ provider: ProviderHealth }>(`/api/admin/providers/${id}`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setProviders((prev) => prev.map((p) => (p.id === id ? res.provider : p)));
      if (payload.apiKey || payload.clearApiKey) {
        setKeyDrafts((prev) => ({ ...prev, [id]: '' }));
      }
      setQuotaDrafts((prev) => ({ ...prev, [id]: String(res.provider.dailyQuotaLimit) }));
      await logAdminAction(
        'provider_updated',
        'provider',
        id,
        JSON.stringify({
          enabled: payload.enabled,
          hasKey: Boolean(payload.apiKey),
          clearedKey: Boolean(payload.clearApiKey),
          dailyQuotaLimit: payload.dailyQuotaLimit,
        })
      );
      toast(`${res.provider.name} configuration updated`, 'success');
    } catch (err) {
      toast('Failed to update provider', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyKey(null);
    }
  };

  const updateDailyBudgetCap = async () => {
    const cap = Number(budgetDraft);
    if (!Number.isFinite(cap) || cap < 50 || cap > 100000) {
      toast('Enter a valid credit cap (50 to 100,000)', 'error');
      return;
    }
    setBusyKey('budget_cap');
    try {
      const res = await apiFetch<{
        dailyEstimatedCreditCap: number;
        budget: {
          dailyEstimatedCreditCap: number;
          totalEstimatedCreditsToday: number;
          capReached: boolean;
        };
      }>('/api/admin/budget', {
        method: 'POST',
        body: JSON.stringify({ dailyEstimatedCreditCap: cap }),
      });
      if (res.budget) setBudgetInfo(res.budget);
      await logAdminAction('budget_updated', 'system', 'daily_credit_cap', `Set daily cap to ${cap}`);
      toast('Daily estimated credit budget updated', 'success');
    } catch (err) {
      toast('Could not update budget cap', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyKey(null);
    }
  };

  const testProvider = async (id: ProviderId) => {
    setBusyKey(`provider_test:${id}`);
    try {
      const res = await apiFetch<{ ok: boolean; configured: boolean; count?: number; error?: string }>(
        `/api/admin/providers/${id}/test`,
        { method: 'POST' }
      );
      await loadServerProviders();
      const nowLabel = new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      if (res.ok) {
        setProviderTestResults((prev) => ({
          ...prev,
          [id]: { ok: true, message: `Passed (${res.count ?? 0} records returned)`, at: nowLabel },
        }));
        toast(`Connection test passed (${res.count ?? 0} sample items)`, 'success');
      } else {
        const msg = res.error || (res.configured ? 'Provider returned an error' : 'Provider not configured');
        setProviderTestResults((prev) => ({
          ...prev,
          [id]: { ok: false, message: msg, at: nowLabel },
        }));
        toast('Connection test returned warning', 'error', msg);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Test failed';
      setProviderTestResults((prev) => ({
        ...prev,
        [id]: { ok: false, message: msg, at: new Date().toLocaleTimeString('en-IN') },
      }));
      toast('Test failed', 'error', msg);
    } finally {
      setBusyKey(null);
    }
  };

  const handleClearSearchCache = async () => {
    setBusyKey('clear_cache');
    try {
      const res = await apiFetch<{ ok: boolean; cacheEntries: number }>('/api/admin/cache/clear', {
        method: 'POST',
      });
      setCacheEntries(res.cacheEntries ?? 0);
      await logAdminAction('cache_cleared', 'system', 'search_cache', 'Cleared server discovery cache');
      toast('Server search cache cleared', 'success');
    } catch (err) {
      toast('Could not clear search cache', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyKey(null);
    }
  };

  const handleClearFailedLogs = async () => {
    setBusyKey('clear_failed_logs');
    try {
      await apiFetch('/api/admin/failed-logs/clear', { method: 'POST' });
      setFailedLogs([]);
      await logAdminAction('failed_logs_cleared', 'system', 'failed_logs', 'Cleared session failed API request logs');
      toast('Failed request logs cleared', 'success');
    } catch (err) {
      toast('Could not clear failed logs', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyKey(null);
    }
  };

  const handleClearAiTelemetry = async () => {
    setBusyKey('clear_ai_telemetry');
    try {
      await apiFetch('/api/admin/ai-telemetry/clear', { method: 'POST' });
      setAiTelemetry([]);
      await logAdminAction('ai_telemetry_cleared', 'system', 'ai_telemetry', 'Cleared session AI telemetry logs');
      toast('AI telemetry cleared', 'success');
    } catch (err) {
      toast('Could not clear AI telemetry', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyKey(null);
    }
  };

  // --- Report Actions ---
  const updateReportStatus = async (r: AbuseReport, status: AbuseReport['status']) => {
    setBusyKey(`report:${r.id}`);
    try {
      await updateDoc(doc(db, 'abuseReports', r.id), {
        status,
        updatedAt: serverTimestamp(),
      });
      await logAdminAction(`report_${status}`, r.targetType, r.targetId, r.reason);
      toast(`Report marked ${status}`, 'success');
    } catch (err) {
      toast('Could not update report', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyKey(null);
    }
  };

  const deleteReport = async (r: AbuseReport) => {
    setBusyKey(`report_del:${r.id}`);
    try {
      await deleteDoc(doc(db, 'abuseReports', r.id));
      await logAdminAction('report_deleted', r.targetType, r.targetId, r.reason);
      setConfirmDeleteId(null);
      toast('Report deleted', 'success');
    } catch (err) {
      toast('Could not delete report', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyKey(null);
    }
  };

  // --- Derived Metrics & Filters ---
  const studentCount = users.filter((u) => u.role === 'student').length;
  const freelancerCount = users.filter((u) => u.role === 'freelancer').length;
  const businessCount = users.filter((u) => u.role === 'business').length;
  const adminCount = users.filter((u) => u.role === 'admin').length;
  const suspendedCount = users.filter((u) => u.status === 'suspended').length;
  const activeProjCount = projects.filter((p) => p.status === 'Published').length;
  const verifiedSchCount = scholarships.filter((s) => s.sourceVerificationStatus === 'Verified').length;
  const pendingSchCount = scholarships.filter((s) => s.sourceVerificationStatus === 'Pending Review').length;
  const activeJobsCount = jobs.filter((j) => j.status === 'active').length;
  const openReportsCount = reports.filter((r) => r.status === 'open').length;
  const configuredProvidersCount = providers.filter((p) => p.configured).length;
  const enabledProvidersCount = providers.filter((p) => p.enabled).length;

  const proposalCountByProject = useMemo(() => {
    const map: Record<string, number> = {};
    for (const p of proposals) {
      map[p.projectId] = (map[p.projectId] || 0) + 1;
    }
    return map;
  }, [proposals]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return users.filter((u) => {
      if (userRoleFilter !== 'All' && u.role !== userRoleFilter) return false;
      if (userStatusFilter !== 'All' && u.status !== userStatusFilter) return false;
      if (!q) return true;
      return (
        u.email.toLowerCase().includes(q) ||
        u.displayName.toLowerCase().includes(q) ||
        u.uid.toLowerCase().includes(q)
      );
    });
  }, [users, userRoleFilter, userStatusFilter, userSearch]);

  const filteredProjects = useMemo(() => {
    const q = projectSearch.trim().toLowerCase();
    return projects.filter((p) => {
      if (projectStatusFilter !== 'All' && p.status !== projectStatusFilter) return false;
      if (!q) return true;
      return (
        p.title.toLowerCase().includes(q) ||
        p.companyName.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        (p.location || '').toLowerCase().includes(q)
      );
    });
  }, [projects, projectStatusFilter, projectSearch]);

  const filteredScholarships = useMemo(() => {
    const q = schSearch.trim().toLowerCase();
    return scholarships.filter((s) => {
      if (schFilter !== 'All' && s.sourceVerificationStatus !== schFilter) return false;
      if (schStatusFilter !== 'All' && s.status !== schStatusFilter) return false;
      if (!q) return true;
      return (
        s.title.toLowerCase().includes(q) ||
        s.provider.toLowerCase().includes(q) ||
        s.country.toLowerCase().includes(q)
      );
    });
  }, [scholarships, schFilter, schStatusFilter, schSearch]);

  const filteredJobs = useMemo(() => {
    const q = jobSearch.trim().toLowerCase();
    return jobs.filter((j) => {
      if (jobStatusFilter !== 'All' && j.status !== jobStatusFilter) return false;
      if (jobProviderFilter !== 'All' && j.sourceProvider !== jobProviderFilter) return false;
      if (!q) return true;
      return (
        j.title.toLowerCase().includes(q) ||
        j.company.toLowerCase().includes(q) ||
        j.location.toLowerCase().includes(q)
      );
    });
  }, [jobs, jobStatusFilter, jobProviderFilter, jobSearch]);

  const filteredProviders = useMemo(() => {
    return providers.filter((p) => providerRoleFilter === 'All' || p.role === providerRoleFilter);
  }, [providers, providerRoleFilter]);

  const filteredReports = useMemo(() => {
    const q = reportSearch.trim().toLowerCase();
    return reports.filter((r) => {
      if (reportFilter !== 'All' && r.status !== reportFilter) return false;
      if (!q) return true;
      return (
        r.reason.toLowerCase().includes(q) ||
        r.targetId.toLowerCase().includes(q) ||
        r.targetType.toLowerCase().includes(q) ||
        (r.details || '').toLowerCase().includes(q)
      );
    });
  }, [reports, reportFilter, reportSearch]);

  const monitoringQ = monitoringSearch.trim().toLowerCase();
  const filteredFailedLogs = useMemo(
    () =>
      failedLogs.filter(
        (f) =>
          !monitoringQ ||
          f.providerName.toLowerCase().includes(monitoringQ) ||
          f.endpoint.toLowerCase().includes(monitoringQ) ||
          f.error.toLowerCase().includes(monitoringQ)
      ),
    [failedLogs, monitoringQ]
  );
  const filteredAiTelemetry = useMemo(
    () =>
      aiTelemetry.filter(
        (t) =>
          !monitoringQ ||
          t.task.toLowerCase().includes(monitoringQ) ||
          t.target.toLowerCase().includes(monitoringQ) ||
          (t.error || '').toLowerCase().includes(monitoringQ)
      ),
    [aiTelemetry, monitoringQ]
  );
  const filteredAuditLogs = useMemo(
    () =>
      auditLogs.filter(
        (log) =>
          !monitoringQ ||
          log.action.toLowerCase().includes(monitoringQ) ||
          log.targetType.toLowerCase().includes(monitoringQ) ||
          (log.actorEmail || '').toLowerCase().includes(monitoringQ) ||
          (log.details || '').toLowerCase().includes(monitoringQ)
      ),
    [auditLogs, monitoringQ]
  );

  const navItems: NavItem[] = [
    { id: 'overview', label: 'Platform Overview', icon: LayoutDashboard, section: 'Operations' },
    { id: 'users', label: 'User Management', icon: Users, badge: users.length, section: 'Operations' },
    { id: 'projects', label: 'Marketplace Projects', icon: FolderKanban, badge: projects.length, section: 'Operations' },
    { id: 'scholarships', label: 'Scholarships', icon: GraduationCap, badge: scholarships.length, section: 'Directories' },
    { id: 'jobs', label: 'Jobs Directory', icon: Briefcase, badge: jobs.length, section: 'Directories' },
    { id: 'providers', label: 'API & Data Sources', icon: KeyRound, section: 'Infrastructure' },
    {
      id: 'reports',
      label: 'Reports & Moderation',
      icon: FileWarning,
      badge: openReportsCount,
      section: 'Infrastructure',
    },
    { id: 'monitoring', label: 'Telemetry & Audit Logs', icon: Activity, section: 'Infrastructure' },
  ];

  const budgetUsagePct = budgetInfo.dailyEstimatedCreditCap
    ? Math.min(100, Math.round((budgetInfo.totalEstimatedCreditsToday / budgetInfo.dailyEstimatedCreditCap) * 100))
    : 0;

  return (
    <DashboardShell
      roleLabel="Admin Console"
      navItems={navItems}
      activeTab={tab}
      onSelectTab={setTab}
      onBackToPublic={onBackToPublic}
      adminToggle={{ inAdminView: true, onToggleAdminView: onExitAdmin }}
    >
      {listenerError && (
        <div className="mb-5 rounded-xl border border-amber-300 dark:border-amber-800/80 bg-amber-50/90 dark:bg-amber-950/30 px-4 py-3 flex items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-200">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{listenerError}</span>
          </div>
          <button
            type="button"
            onClick={() => setListenerError(null)}
            className="text-xs font-semibold underline cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* ===================================================================
          1. PLATFORM OVERVIEW
         =================================================================== */}
      {tab === 'overview' && (
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-slate-950 dark:text-white">
                Platform Operations &amp; Analytics
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5">
                Live Firestore state and server provider telemetry
                {lastSyncedAt ? (
                  <span className="font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400">
                    {' '}· Synced {lastSyncedAt}
                  </span>
                ) : null}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleClearSearchCache}
                disabled={busyKey === 'clear_cache'}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#10182B] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/60 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
              >
                {busyKey === 'clear_cache' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Database className="w-3.5 h-3.5 text-slate-500" />}
                Clear Cache (<span className="font-mono tabular-nums">{cacheEntries}</span>)
              </button>
              <button
                type="button"
                onClick={loadServerProviders}
                disabled={serverLoading}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${serverLoading ? 'animate-spin' : ''}`} />
                Refresh Telemetry
              </button>
            </div>
          </div>

          {/* Clickable KPI Strip */}
          {firestoreLoading && users.length === 0 ? (
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3.5">
              {Array.from({ length: 6 }).map((_, idx) => (
                <div
                  key={idx}
                  className="h-24 rounded-xl border border-slate-200/85 dark:border-slate-800/85 bg-white dark:bg-[#10182B] p-4 animate-pulse"
                >
                  <div className="h-3 w-20 bg-slate-200 dark:bg-slate-800 rounded" />
                  <div className="h-6 w-12 bg-slate-200 dark:bg-slate-800 rounded mt-3" />
                </div>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3.5">
              {[
                {
                  label: 'Total Accounts',
                  value: users.length,
                  hint: suspendedCount > 0 ? `${suspendedCount} suspended` : 'All active',
                  targetTab: 'users',
                  tone: 'text-slate-950 dark:text-white',
                },
                {
                  label: 'Published Projects',
                  value: activeProjCount,
                  hint: `${proposals.length} proposals total`,
                  targetTab: 'projects',
                  tone: 'text-blue-600 dark:text-blue-400',
                },
                {
                  label: 'Verified Scholarships',
                  value: verifiedSchCount,
                  hint: pendingSchCount > 0 ? `${pendingSchCount} pending review` : `${scholarships.length} total`,
                  targetTab: 'scholarships',
                  tone: 'text-emerald-600 dark:text-emerald-400',
                },
                {
                  label: 'Active Jobs',
                  value: activeJobsCount,
                  hint: `${jobs.length} tracked`,
                  targetTab: 'jobs',
                  tone: 'text-slate-950 dark:text-white',
                },
                {
                  label: 'Open Reports',
                  value: openReportsCount,
                  hint: `${reports.length} total reports`,
                  targetTab: 'reports',
                  tone: openReportsCount > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-slate-950 dark:text-white',
                },
                {
                  label: 'Session Failures',
                  value: failedLogs.length,
                  hint: `${aiTelemetry.length} AI calls logged`,
                  targetTab: 'monitoring',
                  tone: failedLogs.length > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-950 dark:text-white',
                },
              ].map((card) => (
                <button
                  key={card.label}
                  type="button"
                  onClick={() => setTab(card.targetTab)}
                  className="text-left rounded-xl border border-slate-200/85 dark:border-slate-800/85 bg-white dark:bg-[#10182B] hover:border-blue-400/70 dark:hover:border-blue-500/50 transition-colors p-4 cursor-pointer group"
                >
                  <div className="flex items-center justify-between gap-1">
                    <p className="text-xs font-medium text-slate-500 dark:text-slate-400 truncate">{card.label}</p>
                    <ArrowUpRight className="w-3.5 h-3.5 text-slate-300 dark:text-slate-600 group-hover:text-blue-600 dark:group-hover:text-blue-400 shrink-0" />
                  </div>
                  <p className={`mt-1.5 text-2xl font-bold font-mono tabular-nums ${card.tone}`}>{card.value}</p>
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate">
                    {card.hint}
                  </p>
                </button>
              ))}
            </div>
          )}

          {/* Charts & Budget Health Row */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className="rounded-xl border border-slate-200/85 dark:border-slate-800/85 bg-white dark:bg-[#10182B] p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-950 dark:text-white">Account Role Distribution</h2>
                <button
                  type="button"
                  onClick={() => setTab('users')}
                  className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                >
                  Manage
                </button>
              </div>
              <SimpleBarChart
                data={[
                  { label: 'Freelancers', value: freelancerCount },
                  { label: 'Businesses', value: businessCount },
                  { label: 'Students', value: studentCount },
                  { label: 'Admins', value: adminCount },
                ]}
                accentClass="bg-gradient-to-r from-blue-600 to-sky-500"
                emptyLabel="No user accounts registered yet"
              />
            </div>

            <div className="rounded-xl border border-slate-200/85 dark:border-slate-800/85 bg-white dark:bg-[#10182B] p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-950 dark:text-white">Directories &amp; Marketplace</h2>
                <button
                  type="button"
                  onClick={() => setTab('projects')}
                  className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                >
                  Inspect
                </button>
              </div>
              <SimpleBarChart
                data={[
                  { label: 'Published Projects', value: activeProjCount },
                  { label: 'Project Proposals', value: proposals.length },
                  { label: 'Verified Scholarships', value: verifiedSchCount },
                  { label: 'Active Jobs', value: activeJobsCount },
                ]}
                accentClass="bg-gradient-to-r from-emerald-600 to-teal-500"
                emptyLabel="No directory records yet"
              />
            </div>

            <div className="rounded-xl border border-slate-200/85 dark:border-slate-800/85 bg-white dark:bg-[#10182B] p-5 flex flex-col justify-between gap-4">
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-950 dark:text-white">Daily API Credit Budget</h2>
                  <span
                    className={`text-xs font-mono tabular-nums font-semibold ${
                      budgetInfo.capReached
                        ? 'text-rose-600 dark:text-rose-400'
                        : budgetUsagePct >= 80
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {budgetUsagePct}% used
                  </span>
                </div>
                <p className="text-2xl font-bold font-mono tabular-nums text-slate-950 dark:text-white">
                  {budgetInfo.totalEstimatedCreditsToday}{' '}
                  <span className="text-sm font-normal text-slate-500 dark:text-slate-400">
                    / {budgetInfo.dailyEstimatedCreditCap} est. credits
                  </span>
                </p>
                <div className="h-2.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      budgetInfo.capReached
                        ? 'bg-rose-600'
                        : budgetUsagePct >= 80
                          ? 'bg-amber-500'
                          : 'bg-blue-600'
                    }`}
                    style={{ width: `${Math.max(2, budgetUsagePct)}%` }}
                  />
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between text-xs">
                <span className="text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  Providers: {configuredProvidersCount}/{providers.length || 10} configured · {enabledProvidersCount} enabled
                </span>
                <button
                  type="button"
                  onClick={() => setTab('providers')}
                  className="font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer shrink-0"
                >
                  Configure →
                </button>
              </div>
            </div>
          </div>

          {/* Operational Summary Split: Provider Health Table + Recent Audit Logs */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="rounded-xl border border-slate-200/85 dark:border-slate-800/85 bg-white dark:bg-[#10182B] overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200/80 dark:border-slate-800/80 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-950 dark:text-white">Live Data Source Status</h2>
                <button
                  type="button"
                  onClick={() => setTab('providers')}
                  className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                >
                  Manage Keys &amp; Quotas
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200/80 dark:border-slate-800/80 text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-[#0B1120]">
                    <tr>
                      <th className="py-2.5 px-4 font-medium">Provider</th>
                      <th className="py-2.5 px-4 font-medium">State</th>
                      <th className="py-2.5 px-4 font-medium text-right">Requests</th>
                      <th className="py-2.5 px-4 font-medium text-right">Check</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {providers.slice(0, 7).map((p) => (
                      <tr key={p.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                        <td className="py-2.5 px-4">
                          <p className="font-medium text-slate-900 dark:text-white">{p.name}</p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">{p.role}</p>
                        </td>
                        <td className="py-2.5 px-4">
                          <span
                            className={`inline-flex items-center gap-1.5 font-medium ${
                              !p.enabled
                                ? 'text-slate-400 dark:text-slate-500'
                                : p.configured
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-amber-600 dark:text-amber-400'
                            }`}
                          >
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${
                                !p.enabled
                                  ? 'bg-slate-400'
                                  : p.configured
                                    ? 'bg-emerald-500'
                                    : 'bg-amber-500'
                              }`}
                            />
                            {!p.enabled ? 'Disabled' : p.configured ? 'Ready' : 'Key Missing'}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-200">
                          {p.requestsMade}/{p.dailyQuotaLimit}
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <button
                            type="button"
                            disabled={busyKey === `provider_test:${p.id}`}
                            onClick={() => testProvider(p.id)}
                            className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer disabled:opacity-50"
                          >
                            {busyKey === `provider_test:${p.id}` ? 'Testing...' : 'Test'}
                          </button>
                        </td>
                      </tr>
                    ))}
                    {providers.length === 0 && (
                      <tr>
                        <td colSpan={4} className="py-6 text-center text-slate-500 dark:text-slate-400">
                          {serverLoading ? 'Loading providers...' : 'No provider metrics loaded yet.'}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200/85 dark:border-slate-800/85 bg-white dark:bg-[#10182B] overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200/80 dark:border-slate-800/80 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-950 dark:text-white">Recent Admin Activity</h2>
                <button
                  type="button"
                  onClick={() => setTab('monitoring')}
                  className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                >
                  Full Audit Log
                </button>
              </div>
              {auditLogs.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  No administrative actions recorded yet. Actions on users, projects, providers, or directories appear here automatically.
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {auditLogs.slice(0, 6).map((log) => (
                    <div key={log.id} className="px-5 py-3 flex items-start justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 dark:text-white truncate">
                          {log.action.replace(/_/g, ' ')} · <span className="font-normal text-slate-500">{log.targetType}</span>
                        </p>
                        <p className="text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {log.details || log.targetId}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                          {formatTimestamp(log.createdAt)}
                        </p>
                        {log.actorEmail && (
                          <p className="text-[10px] text-slate-400 truncate max-w-[140px]">{log.actorEmail}</p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================
          2. USER MANAGEMENT
         =================================================================== */}
      {tab === 'users' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-slate-950 dark:text-white">User Management</h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Inspect accounts, adjust roles, suspend or reactivate access, and export filtered user lists.
              </p>
            </div>
            <button
              type="button"
              onClick={exportUsersCsv}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#10182B] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/60 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> Export CSV ({filteredUsers.length})
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(['All', 'freelancer', 'business', 'student', 'admin'] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setUserRoleFilter(r)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium capitalize transition-colors cursor-pointer ${
                    userRoleFilter === r
                      ? 'bg-blue-600 text-white font-semibold'
                      : 'bg-white dark:bg-[#10182B] border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={userStatusFilter}
                onChange={(e) => setUserStatusFilter(e.target.value as any)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#10182B] text-xs text-slate-800 dark:text-slate-200"
              >
                <option value="All">All Statuses</option>
                <option value="active">Active Only</option>
                <option value="suspended">Suspended Only</option>
              </select>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder="Search email, name, or UID..."
                  className="pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#10182B] text-xs text-slate-900 dark:text-white sm:w-64"
                />
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200/85 dark:border-slate-800/85 bg-white dark:bg-[#10182B] overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-[#0B1120]">
                <tr>
                  <th className="py-2.5 px-4 font-medium">User</th>
                  <th className="py-2.5 px-4 font-medium">Role</th>
                  <th className="py-2.5 px-4 font-medium">Onboarding · Joined</th>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                  <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {filteredUsers.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                      No accounts match the active filters.
                    </td>
                  </tr>
                ) : (
                  filteredUsers.map((u) => {
                    const isSelf = firebaseUser?.uid === u.uid;
                    const busyRole = busyKey === `user_role:${u.uid}`;
                    const busyStatus = busyKey === `user_status:${u.uid}`;
                    return (
                      <tr key={u.uid} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                        <td className="py-2.5 px-4">
                          <div className="flex items-center gap-2.5">
                            <div className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-xs font-bold text-slate-700 dark:text-slate-200 shrink-0">
                              {(u.displayName || u.email || 'U').slice(0, 2).toUpperCase()}
                            </div>
                            <div className="min-w-0">
                              <p className="font-semibold text-slate-950 dark:text-white truncate">
                                {u.displayName}
                                {isSelf ? ' (You)' : ''}
                              </p>
                              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">{u.email}</p>
                            </div>
                          </div>
                        </td>
                        <td className="py-2.5 px-4">
                          <select
                            aria-label={`Change role for ${u.email}`}
                            value={u.role}
                            disabled={isSelf || busyRole}
                            onChange={(e) => changeUserRole(u, e.target.value as UserRole)}
                            className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-xs font-medium capitalize text-slate-800 dark:text-slate-200 disabled:opacity-60"
                          >
                            <option value="freelancer">freelancer</option>
                            <option value="business">business</option>
                            <option value="student">student</option>
                            <option value="admin">admin</option>
                          </select>
                        </td>
                        <td className="py-2.5 px-4 text-xs text-slate-600 dark:text-slate-300">
                          <span>{u.onboardingCompleted ? 'Completed' : 'Pending'}</span>
                          <span className="mx-1.5 text-slate-400">·</span>
                          <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            {formatTimestamp(u.createdAt)}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-xs">
                          <span
                            className={`inline-flex items-center gap-1.5 font-semibold capitalize ${
                              u.status === 'active'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${
                                u.status === 'active' ? 'bg-emerald-500' : 'bg-rose-500'
                              }`}
                            />
                            {u.status}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-3">
                            <button
                              type="button"
                              onClick={() => setInspectedUser(u)}
                              className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" /> Inspect
                            </button>
                            <button
                              type="button"
                              disabled={isSelf || busyStatus}
                              onClick={() => toggleUserStatus(u)}
                              className={`text-xs font-semibold cursor-pointer disabled:opacity-40 ${
                                u.status === 'active'
                                  ? 'text-rose-600 dark:text-rose-400 hover:underline'
                                  : 'text-emerald-600 dark:text-emerald-400 hover:underline'
                              }`}
                            >
                              {busyStatus ? 'Saving...' : u.status === 'active' ? 'Suspend' : 'Reactivate'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {inspectedUser && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
              <div className="max-w-md w-full rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#10182B] p-6 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-bold text-slate-950 dark:text-white">{inspectedUser.displayName}</h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">{inspectedUser.email}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setInspectedUser(null)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <dl className="grid grid-cols-2 gap-3 text-xs border-y border-slate-100 dark:border-slate-800 py-4">
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">User ID</dt>
                    <dd className="font-mono text-[11px] break-all mt-0.5 text-slate-900 dark:text-slate-100">
                      {inspectedUser.uid}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Account Role</dt>
                    <dd className="font-semibold capitalize mt-0.5">{inspectedUser.role}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Status</dt>
                    <dd className="font-semibold capitalize mt-0.5">{inspectedUser.status}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Onboarding</dt>
                    <dd className="font-semibold mt-0.5">
                      {inspectedUser.onboardingCompleted ? 'Completed' : 'Incomplete'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Created</dt>
                    <dd className="font-mono tabular-nums mt-0.5">{formatTimestamp(inspectedUser.createdAt)}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Last Updated</dt>
                    <dd className="font-mono tabular-nums mt-0.5">{formatTimestamp(inspectedUser.updatedAt)}</dd>
                  </div>
                </dl>

                <div className="flex items-center justify-end gap-2">
                  {firebaseUser?.uid !== inspectedUser.uid && (
                    <button
                      type="button"
                      onClick={() => toggleUserStatus(inspectedUser)}
                      className={`px-3.5 py-2 rounded-lg text-xs font-semibold cursor-pointer ${
                        inspectedUser.status === 'active'
                          ? 'bg-rose-600 hover:bg-rose-700 text-white'
                          : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                      }`}
                    >
                      {inspectedUser.status === 'active' ? 'Suspend Account' : 'Reactivate Account'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setInspectedUser(null)}
                    className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold cursor-pointer"
                  >
                    Close
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ===================================================================
          3. MARKETPLACE PROJECTS MODERATION
         =================================================================== */}
      {tab === 'projects' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-slate-950 dark:text-white">
                Marketplace Projects Moderation
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Inspect client postings, pause or close policy violations, and monitor proposal activity.
              </p>
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={projectSearch}
                onChange={(e) => setProjectSearch(e.target.value)}
                placeholder="Search title, company, or skill..."
                className="pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#10182B] text-xs text-slate-900 dark:text-white sm:w-64"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {(['All', 'Published', 'Draft', 'Paused', 'Closed', 'Completed'] as const).map((status) => (
              <button
                key={status}
                type="button"
                onClick={() => setProjectStatusFilter(status)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                  projectStatusFilter === status
                    ? 'bg-blue-600 text-white font-semibold'
                    : 'bg-white dark:bg-[#10182B] border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                {status}
              </button>
            ))}
          </div>

          <div className="rounded-xl border border-slate-200/85 dark:border-slate-800/85 bg-white dark:bg-[#10182B] overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-[#0B1120]">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Project &amp; Company</th>
                  <th className="py-2.5 px-4 font-medium">Budget</th>
                  <th className="py-2.5 px-4 font-medium text-right">Proposals</th>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                  <th className="py-2.5 px-4 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {filteredProjects.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                      No marketplace projects match your current filters.
                    </td>
                  </tr>
                ) : (
                  filteredProjects.map((p) => {
                    const pCount = proposalCountByProject[p.id] || 0;
                    const confirming = confirmDeleteId === `project:${p.id}`;
                    return (
                      <tr key={p.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                        <td className="py-3 px-4">
                          <p className="font-semibold text-slate-950 dark:text-white">{p.title}</p>
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                            {p.companyName} · {p.category} · {p.workMode} · {p.projectType}
                          </p>
                        </td>
                        <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-700 dark:text-slate-200 whitespace-nowrap">
                          {p.currency} {Number(p.budgetMin || 0).toLocaleString()}–{Number(p.budgetMax || 0).toLocaleString()}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-xs font-semibold text-slate-800 dark:text-slate-200">
                          {pCount}
                        </td>
                        <td className="py-3 px-4">
                          <select
                            aria-label={`Project status for ${p.title}`}
                            value={p.status}
                            disabled={busyKey === `project:${p.id}`}
                            onChange={(e) => handleUpdateProjectStatus(p, e.target.value as ProjectStatus)}
                            className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-xs font-medium text-slate-800 dark:text-slate-200"
                          >
                            <option value="Draft">Draft</option>
                            <option value="Published">Published</option>
                            <option value="Paused">Paused</option>
                            <option value="Closed">Closed</option>
                            <option value="Completed">Completed</option>
                          </select>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          {confirming ? (
                            <div className="inline-flex items-center gap-2 text-xs">
                              <button
                                type="button"
                                disabled={busyKey === `project_del:${p.id}`}
                                onClick={() => handleDeleteProject(p)}
                                className="font-semibold text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                              >
                                Confirm Delete
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(`project:${p.id}`)}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" /> Delete
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ===================================================================
          4. SCHOLARSHIPS DIRECTORY
         =================================================================== */}
      {tab === 'scholarships' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-slate-950 dark:text-white">
                Scholarship Management &amp; Source Verification
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Verify official portals, recheck live URLs, update availability status, or remove duplicates.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setAddSchOpen(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" /> Add Verified Scholarship
            </button>
          </div>

          <div className="flex flex-wrap gap-2.5">
            <div className="relative flex-1 min-w-[220px] max-w-sm">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={schSearch}
                onChange={(e) => setSchSearch(e.target.value)}
                placeholder="Filter title, provider, or country..."
                className="w-full pl-8 pr-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#10182B] text-xs text-slate-900 dark:text-white"
              />
            </div>
            <select
              value={schFilter}
              onChange={(e) => setSchFilter(e.target.value)}
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#10182B] text-xs text-slate-800 dark:text-slate-200"
            >
              <option value="All">All Verification States</option>
              <option value="Pending Review">Pending Review</option>
              <option value="Verified">Verified</option>
              <option value="Unverified">Unverified</option>
              <option value="Rejected">Rejected</option>
            </select>
            <select
              value={schStatusFilter}
              onChange={(e) => setSchStatusFilter(e.target.value as any)}
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#10182B] text-xs text-slate-800 dark:text-slate-200"
            >
              <option value="All">All Availability</option>
              <option value="Open">Open</option>
              <option value="Upcoming">Upcoming</option>
              <option value="Closed">Closed</option>
              <option value="Expired">Expired</option>
            </select>
          </div>

          {filteredScholarships.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-[#10182B] p-10 text-center space-y-3">
              <p className="text-sm text-slate-500 dark:text-slate-400">
                {scholarships.length === 0
                  ? 'No curated scholarships stored in Firestore yet.'
                  : 'No scholarships match your active search or status filters.'}
              </p>
              {scholarships.length === 0 && (
                <button
                  type="button"
                  onClick={() => setAddSchOpen(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> Add First Verified Scholarship
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredScholarships.map((s) => {
                const schHref = safeHttpUrl(s.officialApplicationUrl) || safeHttpUrl(s.sourceUrl);
                const rechecking = busyKey === `sch_recheck:${s.id}`;
                const confirming = confirmDeleteId === `sch:${s.id}`;
                return (
                  <div
                    key={s.id}
                    className="rounded-xl border border-slate-200/85 dark:border-slate-800/85 bg-white dark:bg-[#10182B] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                  >
                    <div className="space-y-1 min-w-0">
                      <p className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-1.5">
                        <span>{s.category}</span>
                        <span>·</span>
                        <span>{s.sourceType}</span>
                        <span>·</span>
                        <span
                          className={`font-semibold ${
                            s.sourceVerificationStatus === 'Verified'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : s.sourceVerificationStatus === 'Rejected'
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          {s.sourceVerificationStatus}
                        </span>
                      </p>
                      <h3 className="text-base font-bold text-slate-950 dark:text-white truncate">{s.title}</h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {s.provider} · {s.country} · Deadline:{' '}
                        <span className="font-mono tabular-nums">{s.deadline || 'Not specified'}</span>
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs shrink-0">
                      <select
                        aria-label={`Availability status for ${s.title}`}
                        value={s.status}
                        disabled={busyKey === `sch:${s.id}`}
                        onChange={(e) =>
                          handleUpdateScholarship(s, { status: e.target.value as ScholarshipStatus }, 'scholarship_status_updated')
                        }
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] font-medium text-slate-800 dark:text-slate-200"
                      >
                        <option value="Open">Open</option>
                        <option value="Upcoming">Upcoming</option>
                        <option value="Closed">Closed</option>
                        <option value="Expired">Expired</option>
                      </select>
                      {s.sourceVerificationStatus !== 'Verified' && (
                        <button
                          type="button"
                          disabled={busyKey === `sch:${s.id}`}
                          onClick={() => handleUpdateScholarship(s, { sourceVerificationStatus: 'Verified' }, 'scholarship_verified')}
                          className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer disabled:opacity-60"
                        >
                          Verify
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={rechecking}
                        onClick={() => handleRecheckScholarshipSource(s)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-60"
                      >
                        {rechecking && <Loader2 className="w-3 h-3 animate-spin" />}
                        {rechecking ? 'Checking...' : 'Recheck URL'}
                      </button>
                      <button
                        type="button"
                        disabled={busyKey === `sch:${s.id}`}
                        onClick={() =>
                          handleUpdateScholarship(
                            s,
                            { sourceVerificationStatus: 'Rejected', verifiedFacts: ['Flagged as duplicate or rejected by admin'] },
                            'scholarship_duplicate_rejected'
                          )
                        }
                        className="px-2.5 py-1.5 rounded-lg border border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-300 font-semibold cursor-pointer"
                      >
                        Reject
                      </button>
                      {confirming ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busyKey === `sch_del:${s.id}`}
                            onClick={() => handleDeleteScholarship(s)}
                            className="px-2 py-1.5 rounded-lg bg-rose-600 text-white font-semibold cursor-pointer"
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2 py-1.5 text-slate-500 cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(`sch:${s.id}`)}
                          className="p-1.5 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                          title="Delete scholarship"
                          aria-label={`Delete ${s.title}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                      {schHref && (
                        <a
                          href={schHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="p-1.5 rounded-lg text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40"
                          title="Open official link"
                        >
                          <ExternalLink className="w-4 h-4" />
                        </a>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {addSchOpen && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
              <form
                onSubmit={handleCreateVerifiedScholarship}
                className="max-w-lg w-full rounded-2xl border border-slate-200/85 dark:border-slate-800/85 bg-white dark:bg-[#10182B] p-6 space-y-3.5 max-h-[90vh] overflow-y-auto"
              >
                <div className="flex items-center justify-between">
                  <h2 className="text-lg font-bold text-slate-950 dark:text-white">Add Verified Scholarship</h2>
                  <button
                    type="button"
                    onClick={() => setAddSchOpen(false)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <input
                  required
                  value={newSch.title}
                  onChange={(e) => setNewSch({ ...newSch, title: e.target.value })}
                  placeholder="Official Scholarship Title *"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm text-slate-900 dark:text-white"
                />
                <input
                  required
                  value={newSch.provider}
                  onChange={(e) => setNewSch({ ...newSch, provider: e.target.value })}
                  placeholder="Sponsor / Ministry / University *"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm text-slate-900 dark:text-white"
                />
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <select
                    value={newSch.category}
                    onChange={(e) => setNewSch({ ...newSch, category: e.target.value as any })}
                    className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-xs text-slate-900 dark:text-white"
                  >
                    <option value="Government">Government</option>
                    <option value="Private">Private</option>
                    <option value="University">University</option>
                    <option value="International">International</option>
                    <option value="Fellowship & Grant">Fellowship &amp; Grant</option>
                    <option value="Research">Research</option>
                    <option value="Merit-based">Merit-based</option>
                    <option value="Need-based">Need-based</option>
                  </select>
                  <select
                    value={newSch.sourceType}
                    onChange={(e) => setNewSch({ ...newSch, sourceType: e.target.value as any })}
                    className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-xs text-slate-900 dark:text-white"
                  >
                    <option value="Official Government Portal">Official Government Portal</option>
                    <option value="Official Scholarship Provider">Official Scholarship Provider</option>
                    <option value="Official University Source">Official University Source</option>
                  </select>
                  <select
                    value={newSch.fundingType}
                    onChange={(e) => setNewSch({ ...newSch, fundingType: e.target.value as any })}
                    className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-xs text-slate-900 dark:text-white"
                  >
                    <option value="Stipend / Grant">Stipend / Grant</option>
                    <option value="Full Funding">Full Funding</option>
                    <option value="Partial Funding">Partial Funding</option>
                    <option value="Tuition Waiver">Tuition Waiver</option>
                    <option value="Not specified">Not specified</option>
                  </select>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <input
                    required
                    value={newSch.country}
                    onChange={(e) => setNewSch({ ...newSch, country: e.target.value })}
                    placeholder="Country"
                    className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-xs text-slate-900 dark:text-white"
                  />
                  <input
                    value={newSch.state}
                    onChange={(e) => setNewSch({ ...newSch, state: e.target.value })}
                    placeholder="State / Region"
                    className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-xs text-slate-900 dark:text-white"
                  />
                  <input
                    value={newSch.amount}
                    onChange={(e) => setNewSch({ ...newSch, amount: e.target.value })}
                    placeholder="Amount"
                    className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-xs text-slate-900 dark:text-white"
                  />
                  <input
                    value={newSch.deadline}
                    onChange={(e) => setNewSch({ ...newSch, deadline: e.target.value })}
                    placeholder="YYYY-MM-DD"
                    className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-xs font-mono text-slate-900 dark:text-white"
                  />
                </div>
                <input
                  required
                  type="url"
                  value={newSch.officialApplicationUrl}
                  onChange={(e) => setNewSch({ ...newSch, officialApplicationUrl: e.target.value })}
                  placeholder="Official Application URL (https://...) *"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm text-slate-900 dark:text-white"
                />
                <textarea
                  rows={3}
                  value={newSch.description}
                  onChange={(e) => setNewSch({ ...newSch, description: e.target.value })}
                  placeholder="Summary & eligibility overview..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-sm text-slate-900 dark:text-white"
                />
                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setAddSchOpen(false)}
                    className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={busyKey === 'sch_create'}
                    className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                  >
                    {busyKey === 'sch_create' ? 'Saving...' : 'Save Verified Scholarship'}
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      )}

      {/* ===================================================================
          5. JOBS DIRECTORY
         =================================================================== */}
      {tab === 'jobs' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-slate-950 dark:text-white">
                Job Management &amp; Deduplication
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Inspect stored job records, adjust active/expired state, flag duplicates, or purge invalid rows.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={jobStatusFilter}
                onChange={(e) => setJobStatusFilter(e.target.value as any)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#10182B] text-xs text-slate-800 dark:text-slate-200"
              >
                <option value="All">All Statuses</option>
                <option value="active">Active</option>
                <option value="expired">Expired</option>
                <option value="flagged">Flagged</option>
                <option value="removed">Removed</option>
              </select>
              <select
                value={jobProviderFilter}
                onChange={(e) => setJobProviderFilter(e.target.value)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#10182B] text-xs text-slate-800 dark:text-slate-200"
              >
                <option value="All">All Sources</option>
                <option value="Google Jobs">Google Jobs</option>
                <option value="LinkedIn Jobs">LinkedIn Jobs</option>
                <option value="Other Existing Source">Other Existing Source</option>
              </select>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={jobSearch}
                  onChange={(e) => setJobSearch(e.target.value)}
                  placeholder="Search title, company, city..."
                  className="pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#10182B] text-xs text-slate-900 dark:text-white sm:w-56"
                />
              </div>
            </div>
          </div>

          {filteredJobs.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-[#10182B] p-10 text-center text-sm text-slate-500 dark:text-slate-400">
              {jobs.length === 0
                ? 'No curated job listings stored in Firestore yet.'
                : 'No job listings match the active filters.'}
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredJobs.map((j) => {
                const jobHref = safeHttpUrl(j.originalUrl) || safeHttpUrl(j.applicationUrl);
                const confirming = confirmDeleteId === `job:${j.id}`;
                const busy = busyKey === `job:${j.id}`;
                return (
                  <div
                    key={j.id}
                    className="rounded-xl border border-slate-200/85 dark:border-slate-800/85 bg-white dark:bg-[#10182B] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                  >
                    <div className="min-w-0 space-y-1">
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {j.sourceProvider} · {j.employmentType} · {j.workMode} · Status:{' '}
                        <strong
                          className={
                            j.status === 'active'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : j.status === 'flagged'
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-rose-600 dark:text-rose-400'
                          }
                        >
                          {j.status}
                        </strong>
                      </p>
                      <h3 className="text-base font-bold text-slate-950 dark:text-white truncate">{j.title}</h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {j.company} · {j.location}
                        {j.salary && j.salary !== 'Not specified' ? ` · ${j.salary}` : ''}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs shrink-0">
                      <button
                        type="button"
                        disabled={busy || j.status === 'active'}
                        onClick={() => handleUpdateJobStatus(j, 'active', 'job_activated')}
                        className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer disabled:opacity-45"
                      >
                        Active
                      </button>
                      <button
                        type="button"
                        disabled={busy || j.status === 'expired'}
                        onClick={() => handleUpdateJobStatus(j, 'expired', 'job_expired')}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold cursor-pointer disabled:opacity-45"
                      >
                        Expired
                      </button>
                      <button
                        type="button"
                        disabled={busy || j.status === 'flagged'}
                        onClick={() => handleUpdateJobStatus(j, 'flagged', 'job_flagged_duplicate')}
                        className="px-2.5 py-1.5 rounded-lg border border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-300 font-semibold cursor-pointer disabled:opacity-45"
                      >
                        Flag Duplicate
                      </button>
                      <button
                        type="button"
                        disabled={busy || j.status === 'removed'}
                        onClick={() => handleUpdateJobStatus(j, 'removed', 'job_removed')}
                        className="px-2.5 py-1.5 rounded-lg border border-rose-300 dark:border-rose-800 text-rose-600 dark:text-rose-400 font-semibold cursor-pointer disabled:opacity-45"
                      >
                        Remove
                      </button>
                      {confirming ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busyKey === `job_del:${j.id}`}
                            onClick={() => handleDeleteJob(j)}
                            className="px-2 py-1.5 rounded-lg bg-rose-600 text-white font-semibold cursor-pointer"
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2 py-1.5 text-slate-500 cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(`job:${j.id}`)}
                          className="p-1.5 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                          title="Delete job permanently"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                      {jobHref && (
                        <a
                          href={jobHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="p-1.5 rounded-lg text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40"
                          title="View original posting"
                        >
                          <ExternalLink className="w-4 h-4" />
                        </a>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ===================================================================
          6. API & DATA SOURCES
         =================================================================== */}
      {tab === 'providers' && (
        <div className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-slate-950 dark:text-white">
                API &amp; Data Sources
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5">
                Configure write-only server keys, per-provider daily quotas, estimated credit caps, and live connection checks.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleClearSearchCache}
                disabled={busyKey === 'clear_cache'}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#10182B] text-xs font-medium cursor-pointer whitespace-nowrap disabled:opacity-60"
              >
                <Database className="w-3.5 h-3.5" />
                Clear Cache (<span className="font-mono tabular-nums">{cacheEntries}</span>)
              </button>
              <button
                type="button"
                onClick={loadServerProviders}
                disabled={serverLoading}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#10182B] text-xs font-medium cursor-pointer whitespace-nowrap disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${serverLoading ? 'animate-spin' : ''}`} /> Refresh
              </button>
            </div>
          </div>

          {/* Daily Estimated Credit Budget Cap */}
          <div className="rounded-xl border border-slate-200/85 dark:border-slate-800/85 bg-white dark:bg-[#10182B] p-5 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Global Daily Estimated Credit Budget
                </p>
                <p className="text-lg font-bold font-mono tabular-nums mt-0.5 text-slate-950 dark:text-white">
                  {budgetInfo.totalEstimatedCreditsToday} / {budgetInfo.dailyEstimatedCreditCap} estimated credits today
                  {budgetInfo.capReached && (
                    <span className="ml-2 text-xs text-rose-600 dark:text-rose-400">· Cap Reached</span>
                  )}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <input
                  type="number"
                  min={50}
                  max={100000}
                  value={budgetDraft}
                  onChange={(e) => setBudgetDraft(e.target.value)}
                  className="w-28 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-xs font-mono tabular-nums text-slate-900 dark:text-white"
                />
                <button
                  type="button"
                  disabled={busyKey === 'budget_cap'}
                  onClick={updateDailyBudgetCap}
                  className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                >
                  {busyKey === 'budget_cap' ? 'Saving...' : 'Save Daily Cap'}
                </button>
              </div>
            </div>
            <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  budgetInfo.capReached ? 'bg-rose-600' : budgetUsagePct >= 80 ? 'bg-amber-500' : 'bg-blue-600'
                }`}
                style={{ width: `${Math.max(1, budgetUsagePct)}%` }}
              />
            </div>
          </div>

          {/* Role Filter Bar */}
          <div className="flex flex-wrap gap-1.5">
            {(['All', 'Primary Discovery', 'AI Intelligence', 'Geo & Maps', 'Supplementary'] as const).map((role) => (
              <button
                key={role}
                type="button"
                onClick={() => setProviderRoleFilter(role)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                  providerRoleFilter === role
                    ? 'bg-blue-600 text-white font-semibold'
                    : 'bg-white dark:bg-[#10182B] border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                {role}
              </button>
            ))}
          </div>

          {providers.length === 0 ? (
            <div className="rounded-xl border border-slate-200/85 dark:border-slate-800/85 bg-white dark:bg-[#10182B] p-8 text-center space-y-3">
              <p className="text-sm text-slate-600 dark:text-slate-300">
                {serverLoading ? 'Loading provider status from the server...' : 'No provider metrics returned yet.'}
              </p>
              <button
                type="button"
                onClick={loadServerProviders}
                className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold cursor-pointer"
              >
                Reload Providers
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {filteredProviders.map((p) => {
                const isUpdating = busyKey === `provider:${p.id}`;
                const isTesting = busyKey === `provider_test:${p.id}`;
                const testResult = providerTestResults[p.id];
                const quotaVal = quotaDrafts[p.id] ?? String(p.dailyQuotaLimit);
                return (
                  <div
                    key={p.id}
                    className="rounded-xl border border-slate-200/85 dark:border-slate-800/85 bg-white dark:bg-[#10182B] p-5 space-y-4"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {p.role} ·{' '}
                          <span
                            className={
                              p.configured
                                ? 'font-semibold text-emerald-600 dark:text-emerald-400'
                                : 'font-semibold text-amber-600 dark:text-amber-400'
                            }
                          >
                            {p.configured ? 'Configured' : 'Not Configured'}
                          </span>
                        </p>
                        <h3 className="text-base font-bold text-slate-950 dark:text-white mt-0.5">{p.name}</h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{p.description}</p>
                      </div>
                      <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer shrink-0 select-none">
                        <input
                          type="checkbox"
                          checked={p.enabled}
                          disabled={isUpdating}
                          onChange={(e) => updateProvider(p.id, { enabled: e.target.checked })}
                          className="rounded accent-blue-600"
                        />
                        Enabled
                      </label>
                    </div>

                    <div className="grid grid-cols-5 gap-2 text-center bg-slate-50 dark:bg-[#070C17] border border-slate-200/70 dark:border-slate-800/80 p-3 rounded-lg font-mono tabular-nums text-xs">
                      <div>
                        <span className="text-[10px] text-slate-400 block">Req</span>
                        <strong>{p.requestsMade}</strong>
                      </div>
                      <div>
                        <span className="text-[10px] text-slate-400 block">OK</span>
                        <strong className="text-emerald-600 dark:text-emerald-400">{p.successfulRequests}</strong>
                      </div>
                      <div>
                        <span className="text-[10px] text-slate-400 block">Fail</span>
                        <strong className={p.failedRequests > 0 ? 'text-rose-600 dark:text-rose-400' : ''}>
                          {p.failedRequests}
                        </strong>
                      </div>
                      <div>
                        <span className="text-[10px] text-slate-400 block">Credits</span>
                        <strong>{p.estimatedCreditsConsumed ?? p.creditsConsumed}</strong>
                      </div>
                      <div>
                        <span className="text-[10px] text-slate-400 block">Cap</span>
                        <strong>{p.dailyQuotaLimit}</strong>
                      </div>
                    </div>

                    <div className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap justify-between gap-2">
                      <span>
                        Confirmed Balance:{' '}
                        <strong className="font-mono tabular-nums text-slate-700 dark:text-slate-200">
                          {p.confirmedCreditsRemaining !== null && p.confirmedCreditsRemaining !== undefined
                            ? p.confirmedCreditsRemaining
                            : 'Not returned by API'}
                        </strong>
                      </span>
                      {p.costNote && <span className="truncate">{p.costNote}</span>}
                    </div>

                    {p.lastError && (
                      <p className="text-xs text-rose-600 dark:text-rose-400 break-words bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200/80 dark:border-rose-900/60 rounded-lg px-3 py-2">
                        Last Error: {p.lastError}
                      </p>
                    )}

                    {/* Per-provider Daily Quota editor */}
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="text-slate-500 dark:text-slate-400">Daily Request Quota</span>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min={1}
                          max={10000}
                          value={quotaVal}
                          onChange={(e) => setQuotaDrafts((prev) => ({ ...prev, [p.id]: e.target.value }))}
                          className="w-24 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-xs font-mono tabular-nums text-slate-900 dark:text-white"
                        />
                        <button
                          type="button"
                          disabled={isUpdating}
                          onClick={() => updateProvider(p.id, { dailyQuotaLimit: Number(quotaVal) })}
                          className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-60"
                        >
                          Save Quota
                        </button>
                      </div>
                    </div>

                    {p.id !== 'gemini' && p.id !== 'openstreetmap' && (
                      <div className="flex flex-wrap gap-2">
                        <input
                          type="password"
                          value={keyDrafts[p.id] || ''}
                          onChange={(e) => setKeyDrafts((prev) => ({ ...prev, [p.id]: e.target.value }))}
                          placeholder={`Set ${p.requiredEnvKey} (write-only server secret)`}
                          className="flex-1 min-w-[180px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#070C17] text-xs text-slate-900 dark:text-white"
                        />
                        <button
                          type="button"
                          disabled={isUpdating}
                          onClick={() => updateProvider(p.id, { apiKey: keyDrafts[p.id] || '' })}
                          className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-60"
                        >
                          Save Key
                        </button>
                        <button
                          type="button"
                          disabled={isUpdating}
                          onClick={() => updateProvider(p.id, { clearApiKey: true })}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap disabled:opacity-60"
                          title="Clear runtime override key and fall back to server environment variable"
                        >
                          Reset Key
                        </button>
                      </div>
                    )}

                    {p.id === 'gemini' && (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Gemini API key is injected securely via server environment (<span className="font-mono">GEMINI_API_KEY</span>).
                      </p>
                    )}

                    {testResult && (
                      <div
                        className={`text-xs rounded-lg px-3 py-2 flex items-center justify-between gap-2 ${
                          testResult.ok
                            ? 'bg-emerald-50/80 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-900/60'
                            : 'bg-amber-50/80 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 border border-amber-200/80 dark:border-amber-900/60'
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5 min-w-0">
                          {testResult.ok ? (
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          ) : (
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          )}
                          <span className="truncate">{testResult.message}</span>
                        </span>
                        <span className="font-mono tabular-nums text-[10px] shrink-0">{testResult.at}</span>
                      </div>
                    )}

                    <div className="flex items-center justify-between pt-2.5 border-t border-slate-100 dark:border-slate-800 text-xs">
                      <span className="text-slate-400 font-mono tabular-nums">
                        Last sync: {p.lastSuccessfulSync ? new Date(p.lastSuccessfulSync).toLocaleTimeString() : 'Never'}
                      </span>
                      <button
                        type="button"
                        disabled={isTesting}
                        onClick={() => testProvider(p.id)}
                        className="inline-flex items-center gap-1.5 font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer disabled:opacity-60"
                      >
                        {isTesting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        {isTesting ? 'Testing...' : 'Test Connection'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ===================================================================
          7. REPORTS & MODERATION
         =================================================================== */}
      {tab === 'reports' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-slate-950 dark:text-white">
                Reported Content, Broken Links &amp; Duplicates
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Review flagged items across leads, projects, jobs, scholarships, and user accounts.
              </p>
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={reportSearch}
                onChange={(e) => setReportSearch(e.target.value)}
                placeholder="Search reason or target ID..."
                className="pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#10182B] text-xs text-slate-900 dark:text-white sm:w-64"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {(['All', 'open', 'reviewed', 'resolved', 'dismissed'] as const).map((status) => (
              <button
                key={status}
                type="button"
                onClick={() => setReportFilter(status)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium capitalize cursor-pointer transition-colors ${
                  reportFilter === status
                    ? 'bg-blue-600 text-white font-semibold'
                    : 'bg-white dark:bg-[#10182B] border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                {status}
              </button>
            ))}
          </div>

          {filteredReports.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-[#10182B] p-10 text-center text-sm text-slate-500 dark:text-slate-400">
              {reports.length === 0
                ? 'No abuse, broken-link, or duplicate reports submitted.'
                : 'No reports match the current filter.'}
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredReports.map((r) => {
                const busy = busyKey === `report:${r.id}`;
                const confirming = confirmDeleteId === `report:${r.id}`;
                return (
                  <div
                    key={r.id}
                    className="rounded-xl border border-slate-200/85 dark:border-slate-800/85 bg-white dark:bg-[#10182B] p-5 flex flex-wrap items-center justify-between gap-4"
                  >
                    <div className="space-y-1 min-w-0">
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        <span className="capitalize font-medium">{r.targetType}</span> · ID:{' '}
                        <span className="font-mono">{r.targetId}</span> · Status:{' '}
                        <strong
                          className={`capitalize ${
                            r.status === 'open'
                              ? 'text-amber-600 dark:text-amber-400'
                              : r.status === 'resolved'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {r.status}
                        </strong>
                        <span className="mx-1.5">·</span>
                        <span className="font-mono tabular-nums">{formatTimestamp(r.createdAt)}</span>
                      </p>
                      <p className="text-sm font-semibold text-slate-950 dark:text-white">{r.reason}</p>
                      {r.details && <p className="text-xs text-slate-500 dark:text-slate-400">{r.details}</p>}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs shrink-0">
                      {r.status === 'open' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => updateReportStatus(r, 'reviewed')}
                          className="px-3 py-1.5 rounded-lg border border-blue-300 dark:border-blue-800 text-blue-600 dark:text-blue-400 font-semibold cursor-pointer disabled:opacity-60"
                        >
                          Mark Reviewed
                        </button>
                      )}
                      {(r.status === 'open' || r.status === 'reviewed') && (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => updateReportStatus(r, 'resolved')}
                            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer disabled:opacity-60"
                          >
                            Resolve
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => updateReportStatus(r, 'dismissed')}
                            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold cursor-pointer disabled:opacity-60"
                          >
                            Dismiss
                          </button>
                        </>
                      )}
                      {(r.status === 'resolved' || r.status === 'dismissed') && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => updateReportStatus(r, 'open')}
                          className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold cursor-pointer disabled:opacity-60"
                        >
                          Reopen
                        </button>
                      )}
                      {confirming ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busyKey === `report_del:${r.id}`}
                            onClick={() => deleteReport(r)}
                            className="px-2.5 py-1.5 rounded-lg bg-rose-600 text-white font-semibold cursor-pointer"
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2 py-1.5 text-slate-500 cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(`report:${r.id}`)}
                          className="p-1.5 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                          title="Delete report"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ===================================================================
          8. TELEMETRY & AUDIT LOGS
         =================================================================== */}
      {tab === 'monitoring' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-slate-950 dark:text-white">
                Telemetry &amp; Audit Logs
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Live server error streams, AI execution telemetry, and immutable Firestore admin audit trails.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={monitoringSearch}
                  onChange={(e) => setMonitoringSearch(e.target.value)}
                  placeholder="Filter logs..."
                  className="pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#10182B] text-xs text-slate-900 dark:text-white sm:w-48"
                />
              </div>
              <button
                type="button"
                onClick={loadServerProviders}
                disabled={serverLoading}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#10182B] text-xs font-medium cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${serverLoading ? 'animate-spin' : ''}`} /> Refresh
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className="rounded-xl border border-slate-200/85 dark:border-slate-800/85 bg-white dark:bg-[#10182B] p-5 flex flex-col">
              <div className="flex items-center justify-between gap-2 mb-3">
                <h2 className="text-sm font-bold flex items-center gap-2 text-slate-950 dark:text-white">
                  <AlertTriangle className="w-4 h-4 text-rose-600" /> Failed Request Logs
                </h2>
                {failedLogs.length > 0 && (
                  <button
                    type="button"
                    disabled={busyKey === 'clear_failed_logs'}
                    onClick={handleClearFailedLogs}
                    className="text-[11px] font-semibold text-slate-500 hover:text-rose-600 cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>
              {filteredFailedLogs.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 py-10 text-center">
                  No failed external API requests logged in this session.
                </p>
              ) : (
                <div className="space-y-2 max-h-[28rem] overflow-y-auto pr-1">
                  {filteredFailedLogs.map((f) => (
                    <div
                      key={f.id}
                      className="p-3 rounded-lg bg-slate-50 dark:bg-[#070C17] border border-slate-200/70 dark:border-slate-800/70 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-semibold text-rose-600 dark:text-rose-400 truncate">
                          {f.providerName} · {f.endpoint}
                        </p>
                        <span className="text-[10px] font-mono tabular-nums text-slate-400 shrink-0">
                          {new Date(f.timestamp).toLocaleTimeString()}
                        </span>
                      </div>
                      <p className="text-slate-600 dark:text-slate-300 mt-1 break-words">{f.error}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-slate-200/85 dark:border-slate-800/85 bg-white dark:bg-[#10182B] p-5 flex flex-col">
              <div className="flex items-center justify-between gap-2 mb-3">
                <h2 className="text-sm font-bold flex items-center gap-2 text-slate-950 dark:text-white">
                  <Database className="w-4 h-4 text-blue-600" /> AI Request Telemetry
                </h2>
                {aiTelemetry.length > 0 && (
                  <button
                    type="button"
                    disabled={busyKey === 'clear_ai_telemetry'}
                    onClick={handleClearAiTelemetry}
                    className="text-[11px] font-semibold text-slate-500 hover:text-blue-600 cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>
              {filteredAiTelemetry.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 py-10 text-center">
                  No AI requests recorded in this server session yet.
                </p>
              ) : (
                <div className="space-y-2 max-h-[28rem] overflow-y-auto pr-1">
                  {filteredAiTelemetry.map((t) => (
                    <div
                      key={t.id}
                      className="p-3 rounded-lg bg-slate-50 dark:bg-[#070C17] border border-slate-200/70 dark:border-slate-800/70 text-xs space-y-1"
                    >
                      <div className="flex justify-between gap-3">
                        <p className="font-semibold capitalize text-slate-900 dark:text-white truncate">
                          {t.task.replace(/_/g, ' ')}: {t.target}
                        </p>
                        <span
                          className={`font-mono tabular-nums shrink-0 font-semibold ${
                            t.success ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {t.success ? `${t.confidenceScore ?? '--'}%` : 'Failed'}
                        </span>
                      </div>
                      {t.error && <p className="text-rose-600 dark:text-rose-400 break-words">{t.error}</p>}
                      <p className="text-[10px] font-mono tabular-nums text-slate-400">
                        {new Date(t.timestamp).toLocaleTimeString()}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-slate-200/85 dark:border-slate-800/85 bg-white dark:bg-[#10182B] p-5 flex flex-col">
              <h2 className="text-sm font-bold mb-3 flex items-center gap-2 text-slate-950 dark:text-white">
                <Shield className="w-4 h-4 text-violet-600" /> Admin Audit Logs
              </h2>
              {filteredAuditLogs.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 py-10 text-center">
                  No administrative actions logged yet.
                </p>
              ) : (
                <div className="space-y-2 max-h-[28rem] overflow-y-auto pr-1">
                  {filteredAuditLogs.map((log) => (
                    <div
                      key={log.id}
                      className="p-3 rounded-lg bg-slate-50 dark:bg-[#070C17] border border-slate-200/70 dark:border-slate-800/70 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-semibold text-slate-900 dark:text-white truncate">
                          {log.action.replace(/_/g, ' ')} · {log.targetType}
                        </p>
                        <span className="text-[10px] font-mono tabular-nums text-slate-400 shrink-0">
                          {formatTimestamp(log.createdAt)}
                        </span>
                      </div>
                      <p className="text-slate-600 dark:text-slate-300 break-words">{log.details || log.targetId}</p>
                      {log.actorEmail && (
                        <p className="text-[10px] text-slate-400 truncate">By {log.actorEmail}</p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </DashboardShell>
  );
}
