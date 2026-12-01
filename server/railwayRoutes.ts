import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import {
  type AuthenticatedRequest,
  createRateLimiter,
  hashPassword,
  requireAuth,
  signRailwaySessionToken,
  verifyPassword,
} from './auth.ts';
import { isRailwayDbConfigured, queryRailway } from './db/railway.ts';

const authRegisterLimiter = createRateLimiter('railway-register', 15, 60 * 1000);
const authLoginLimiter = createRateLimiter('railway-login', 25, 60 * 1000);

const VALID_ROLES = new Set(['student', 'freelancer', 'business']);

const OWNER_SCOPED_COLLECTIONS = new Set([
  'savedLeads',
  'crmPipelines',
  'crmActivities',
  'pitchDrafts',
  'leads',
  'leadAnalyses',
  'savedJobs',
  'jobApplications',
  'jobAlerts',
  'savedScholarships',
  'scholarshipApplications',
  'scholarshipReminders',
]);

const PROFILE_COLLECTIONS = new Set([
  'freelancerProfiles',
  'businessProfiles',
  'studentProfiles',
  'notificationPreferences',
]);

const PUBLIC_READ_PROFILE_COLLECTIONS = new Set([
  'freelancerProfiles',
  'businessProfiles',
]);

const ADMIN_ONLY_COLLECTIONS = new Set([
  'admins',
  'providerConfigs',
  'platformAuditLogs',
]);

const ALL_COLLECTIONS = new Set([
  'users',
  ...OWNER_SCOPED_COLLECTIONS,
  ...PROFILE_COLLECTIONS,
  ...ADMIN_ONLY_COLLECTIONS,
  'notifications',
  'opportunities',
  'projects',
  'proposals',
  'conversations',
  'messages',
  'reports',
]);

interface DbDocRow {
  doc_id: string;
  owner_uid: string | null;
  data: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

interface RailwayUserRow {
  uid: string;
  email: string;
  password_hash: string;
  display_name: string;
  role: string;
  status: string;
  onboarding_completed: boolean;
  photo_url: string;
  created_at: string;
  updated_at: string;
}

function resolveTimestamps(value: unknown): unknown {
  const nowIso = new Date().toISOString();
  if (Array.isArray(value)) {
    return value.map((item) => resolveTimestamps(item));
  }
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (obj.__railwayServerTimestamp === true) {
      return nowIso;
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      out[k] = resolveTimestamps(v);
    }
    return out;
  }
  return value;
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;
}

function canReadDoc(
  collection: string,
  docId: string,
  data: Record<string, unknown>,
  user?: { uid: string; isAdmin: boolean }
): boolean {
  if (!user) {
    return collection === 'projects' && data.status === 'Published';
  }
  if (user.isAdmin) return true;
  if (ADMIN_ONLY_COLLECTIONS.has(collection)) return false;
  if (PUBLIC_READ_PROFILE_COLLECTIONS.has(collection)) return true;
  if (collection === 'users' || PROFILE_COLLECTIONS.has(collection)) {
    return docId === user.uid || data.uid === user.uid;
  }
  if (OWNER_SCOPED_COLLECTIONS.has(collection)) {
    return data.ownerId === user.uid;
  }
  if (collection === 'notifications') {
    return data.userId === user.uid || data.ownerId === user.uid;
  }
  if (collection === 'opportunities' || collection === 'projects') {
    return true;
  }
  if (collection === 'proposals') {
    return (
      data.freelancerId === user.uid ||
      data.businessId === user.uid ||
      data.ownerId === user.uid
    );
  }
  if (collection === 'conversations') {
    const parts = Array.isArray(data.participantIds) ? data.participantIds : [];
    return (
      data.businessId === user.uid ||
      data.freelancerId === user.uid ||
      parts.includes(user.uid)
    );
  }
  if (collection === 'messages') {
    const parts = Array.isArray(data.participantIds) ? data.participantIds : [];
    return (
      data.senderId === user.uid ||
      data.businessId === user.uid ||
      data.freelancerId === user.uid ||
      parts.includes(user.uid)
    );
  }
  if (collection === 'reports') {
    return data.reporterId === user.uid;
  }
  return false;
}

function canWriteDoc(
  collection: string,
  docId: string,
  existingData: Record<string, unknown> | null,
  nextData: Record<string, unknown>,
  user: { uid: string; isAdmin: boolean }
): boolean {
  if (user.isAdmin) return true;
  if (ADMIN_ONLY_COLLECTIONS.has(collection)) return false;
  if (collection === 'users') {
    if (docId !== user.uid) return false;
    if (nextData.role === 'admin' && existingData?.role !== 'admin') return false;
    if (nextData.status === 'suspended' && existingData?.status !== 'suspended') return false;
    return true;
  }
  if (PROFILE_COLLECTIONS.has(collection)) {
    return docId === user.uid;
  }
  if (OWNER_SCOPED_COLLECTIONS.has(collection)) {
    if (existingData && existingData.ownerId && existingData.ownerId !== user.uid) return false;
    return !nextData.ownerId || nextData.ownerId === user.uid;
  }
  if (collection === 'notifications') {
    if (existingData && existingData.userId && existingData.userId !== user.uid) return false;
    return true;
  }
  if (collection === 'opportunities') {
    if (existingData && existingData.ownerId && existingData.ownerId !== user.uid) return false;
    return !nextData.ownerId || nextData.ownerId === user.uid;
  }
  if (collection === 'projects') {
    if (
      existingData &&
      existingData.businessId &&
      existingData.businessId !== user.uid &&
      existingData.ownerId !== user.uid
    ) {
      return false;
    }
    return true;
  }
  if (collection === 'proposals') {
    if (existingData) {
      return (
        existingData.freelancerId === user.uid ||
        existingData.businessId === user.uid ||
        existingData.ownerId === user.uid
      );
    }
    return (
      nextData.freelancerId === user.uid ||
      nextData.ownerId === user.uid ||
      nextData.businessId === user.uid
    );
  }
  if (collection === 'conversations') {
    if (existingData) {
      const parts = Array.isArray(existingData.participantIds) ? existingData.participantIds : [];
      return (
        existingData.businessId === user.uid ||
        existingData.freelancerId === user.uid ||
        parts.includes(user.uid)
      );
    }
    const parts = Array.isArray(nextData.participantIds) ? nextData.participantIds : [];
    return (
      nextData.businessId === user.uid ||
      nextData.freelancerId === user.uid ||
      parts.includes(user.uid)
    );
  }
  if (collection === 'messages') {
    if (existingData) {
      return existingData.senderId === user.uid;
    }
    return nextData.senderId === user.uid;
  }
  if (collection === 'reports') {
    if (existingData) return false;
    return nextData.reporterId === user.uid;
  }
  return false;
}

function getOwnerUid(collection: string, docId: string, data: Record<string, unknown>, fallbackUid: string): string {
  if (collection === 'users' || PROFILE_COLLECTIONS.has(collection)) return docId;
  if (typeof data.ownerId === 'string' && data.ownerId) return data.ownerId;
  if (typeof data.businessId === 'string' && data.businessId) return data.businessId;
  if (typeof data.userId === 'string' && data.userId) return data.userId;
  return fallbackUid;
}

async function loadRailwayUserContext(uid: string) {
  const userRes = await queryRailway<RailwayUserRow>(
    `SELECT uid, email, display_name, role, status, onboarding_completed, photo_url, created_at, updated_at
     FROM railway_users WHERE uid = $1`,
    [uid]
  );
  if (userRes.rows.length === 0) return null;
  const u = userRes.rows[0];

  const docsRes = await queryRailway<DbDocRow>(
    `SELECT collection_name, doc_id, data FROM railway_documents
     WHERE doc_id = $1 AND collection_name IN ('users', 'freelancerProfiles', 'businessProfiles', 'studentProfiles')`,
    [uid]
  );

  const byCol = new Map<string, Record<string, unknown>>();
  for (const row of docsRes.rows as Array<DbDocRow & { collection_name: string }>) {
    byCol.set(row.collection_name, row.data);
  }

  const account = byCol.get('users') || {
    uid: u.uid,
    email: u.email,
    displayName: u.display_name,
    photoURL: u.photo_url,
    role: u.role,
    status: u.status,
    onboardingCompleted: u.onboarding_completed,
    createdAt: u.created_at,
    updatedAt: u.updated_at,
  };

  return {
    user: {
      uid: u.uid,
      email: u.email,
      displayName: u.display_name,
      photoURL: u.photo_url,
      emailVerified: true,
    },
    account,
    freelancerProfile: byCol.get('freelancerProfiles') || null,
    businessProfile: byCol.get('businessProfiles') || null,
    studentProfile: byCol.get('studentProfiles') || null,
  };
}

export function registerRailwayRoutes(app: Express): void {
  // Public capability & health check (no secrets exposed)
  app.get('/api/auth/providers', (_req: Request, res: Response) => {
    res.json({
      railwayConfigured: isRailwayDbConfigured(),
      googleEnabled: true,
    });
  });

  app.get('/api/db/health', async (_req: Request, res: Response) => {
    if (!isRailwayDbConfigured()) {
      res.status(503).json({
        connected: false,
        configured: false,
        error: 'RAILWAY_DATABASE_URL is not configured in environment secrets.',
      });
      return;
    }
    try {
      await queryRailway('SELECT 1 AS ok');
      res.json({ connected: true, configured: true });
    } catch (err) {
      res.status(503).json({
        connected: false,
        configured: true,
        error: err instanceof Error ? err.message : 'Unable to reach Railway PostgreSQL.',
      });
    }
  });

  // Email + Password Registration backed by Railway PostgreSQL
  app.post('/api/auth/register', authRegisterLimiter, async (req: Request, res: Response) => {
    if (!isRailwayDbConfigured()) {
      res.status(503).json({
        error:
          'Railway database is not connected yet. Add RAILWAY_DATABASE_URL in Settings → Secrets and try again.',
      });
      return;
    }

    try {
      const email = String(req.body?.email || '').trim().toLowerCase();
      const password = String(req.body?.password || '');
      const fullName = String(req.body?.fullName || '').trim().slice(0, 120);
      const requestedRole = String(req.body?.role || 'freelancer');
      const role = VALID_ROLES.has(requestedRole) ? requestedRole : 'freelancer';

      if (!isValidEmail(email)) {
        res.status(400).json({ error: 'Please enter a valid email address.' });
        return;
      }
      if (password.length < 6 || password.length > 128) {
        res.status(400).json({ error: 'Password must be between 6 and 128 characters.' });
        return;
      }
      if (!fullName) {
        res.status(400).json({ error: 'Please enter your name or company name.' });
        return;
      }

      const existing = await queryRailway<{ uid: string }>(
        'SELECT uid FROM railway_users WHERE email = $1',
        [email]
      );
      if (existing.rows.length > 0) {
        res.status(409).json({
          error: 'An account already exists with this email. Please sign in instead.',
        });
        return;
      }

      const uid = `rw_${crypto.randomUUID().replace(/-/g, '')}`;
      const passwordHash = await hashPassword(password);
      const nowIso = new Date().toISOString();

      await queryRailway(
        `INSERT INTO railway_users (uid, email, password_hash, display_name, role, status, onboarding_completed, photo_url)
         VALUES ($1, $2, $3, $4, $5, 'active', FALSE, '')`,
        [uid, email, passwordHash, fullName, role]
      );

      const accountDoc = {
        uid,
        email,
        displayName: fullName,
        photoURL: '',
        role,
        status: 'active',
        onboardingCompleted: false,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      await queryRailway(
        `INSERT INTO railway_documents (collection_name, doc_id, owner_uid, data)
         VALUES ('users', $1, $1, $2::jsonb)
         ON CONFLICT (collection_name, doc_id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`,
        [uid, JSON.stringify(accountDoc)]
      );

      const token = signRailwaySessionToken({ uid, email, role });
      res.status(201).json({
        token,
        user: {
          uid,
          email,
          displayName: fullName,
          photoURL: '',
          emailVerified: true,
        },
        account: accountDoc,
        freelancerProfile: null,
        businessProfile: null,
        studentProfile: null,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Registration failed.',
      });
    }
  });

  // Email + Password Login backed by Railway PostgreSQL
  app.post('/api/auth/login', authLoginLimiter, async (req: Request, res: Response) => {
    if (!isRailwayDbConfigured()) {
      res.status(503).json({
        error:
          'Railway database is not connected yet. Add RAILWAY_DATABASE_URL in Settings → Secrets and try again.',
      });
      return;
    }

    try {
      const email = String(req.body?.email || '').trim().toLowerCase();
      const password = String(req.body?.password || '');

      if (!isValidEmail(email) || !password) {
        res.status(400).json({ error: 'Please enter a valid email and password.' });
        return;
      }

      const found = await queryRailway<RailwayUserRow>(
        `SELECT uid, email, password_hash, display_name, role, status, onboarding_completed, photo_url
         FROM railway_users WHERE email = $1`,
        [email]
      );
      if (found.rows.length === 0) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }

      const row = found.rows[0];
      const matches = await verifyPassword(password, row.password_hash);
      if (!matches) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }

      if (row.status === 'suspended') {
        res.status(403).json({ error: 'This account has been suspended by an administrator.' });
        return;
      }

      const ctx = await loadRailwayUserContext(row.uid);
      if (!ctx) {
        res.status(404).json({ error: 'Account record not found.' });
        return;
      }

      const token = signRailwaySessionToken({
        uid: row.uid,
        email: row.email,
        role: row.role,
      });

      res.json({ token, ...ctx });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Sign-in failed.',
      });
    }
  });

  app.post('/api/auth/reset-password', authLoginLimiter, async (req: Request, res: Response) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    res.json({
      ok: true,
      message:
        'If an account exists for that email, contact your workspace administrator or update your password from Account Settings once signed in.',
    });
  });

  app.get('/api/auth/me', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    if (req.user?.provider !== 'railway') {
      res.status(400).json({ error: 'Not a Railway session.' });
      return;
    }
    try {
      const ctx = await loadRailwayUserContext(req.user.uid);
      if (!ctx) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      res.json(ctx);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed loading profile.' });
    }
  });

  app.post('/api/auth/onboarding', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    if (!req.user || req.user.provider !== 'railway') {
      res.status(400).json({ error: 'Not a Railway session.' });
      return;
    }
    try {
      const uid = req.user.uid;
      const requestedRole = String(req.body?.role || 'freelancer');
      const role = VALID_ROLES.has(requestedRole) ? requestedRole : 'freelancer';
      const details = (req.body?.details || {}) as Record<string, unknown>;
      const nowIso = new Date().toISOString();

      const displayName = String(
        details.fullName || details.companyName || req.user.email.split('@')[0] || 'User'
      )
        .trim()
        .slice(0, 115);

      await queryRailway(
        `UPDATE railway_users
         SET role = $2, display_name = $3, onboarding_completed = TRUE, updated_at = NOW()
         WHERE uid = $1`,
        [uid, role, displayName]
      );

      const userRes = await queryRailway<{ created_at: string }>(
        'SELECT created_at FROM railway_users WHERE uid = $1',
        [uid]
      );
      const createdAt = userRes.rows[0]?.created_at || nowIso;

      const accountDoc = {
        uid,
        email: req.user.email,
        displayName,
        photoURL: '',
        role,
        status: 'active',
        onboardingCompleted: true,
        createdAt,
        updatedAt: nowIso,
      };
      await queryRailway(
        `INSERT INTO railway_documents (collection_name, doc_id, owner_uid, data)
         VALUES ('users', $1, $1, $2::jsonb)
         ON CONFLICT (collection_name, doc_id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`,
        [uid, JSON.stringify(accountDoc)]
      );

      if (role === 'freelancer') {
        const freelancerDoc = {
          uid,
          fullName: String(details.fullName || displayName || 'Freelancer').slice(0, 115),
          photoURL: '',
          headline: String(details.headline || 'Independent Freelance Specialist').slice(0, 175),
          description: String(details.description || '').slice(0, 2000),
          skills: Array.isArray(details.skills) ? details.skills.slice(0, 24) : ['Social Media', 'Strategy'],
          services: Array.isArray(details.services) ? details.services.slice(0, 16) : ['Social Media Management'],
          experienceLevel: String(details.experienceLevel || 'Intermediate'),
          portfolioLinks: Array.isArray(details.portfolioLinks) ? details.portfolioLinks.slice(0, 10) : [],
          website: String(details.website || '').slice(0, 290),
          country: String(details.country || 'India').slice(0, 75),
          state: String(details.state || 'Rajasthan').slice(0, 75),
          city: String(details.city || 'Jaipur').slice(0, 75),
          workPreference: String(details.workPreference || 'Remote'),
          minBudget: Number(details.minBudget) || 5000,
          preferredIndustries: Array.isArray(details.preferredIndustries)
            ? details.preferredIndustries.slice(0, 16)
            : ['Restaurants', 'Startups'],
          createdAt,
          updatedAt: nowIso,
        };
        await queryRailway(
          `INSERT INTO railway_documents (collection_name, doc_id, owner_uid, data)
           VALUES ('freelancerProfiles', $1, $1, $2::jsonb)
           ON CONFLICT (collection_name, doc_id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`,
          [uid, JSON.stringify(freelancerDoc)]
        );
      } else if (role === 'student') {
        const studentDoc = {
          uid,
          fullName: String(details.fullName || displayName || 'Student').trim().slice(0, 115) || 'Student',
          photoURL: '',
          educationLevel: String(details.educationLevel || 'Undergraduate'),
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
          preferredFunding: String(details.preferredFunding || 'Any'),
          createdAt,
          updatedAt: nowIso,
        };
        await queryRailway(
          `INSERT INTO railway_documents (collection_name, doc_id, owner_uid, data)
           VALUES ('studentProfiles', $1, $1, $2::jsonb)
           ON CONFLICT (collection_name, doc_id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`,
          [uid, JSON.stringify(studentDoc)]
        );
      } else {
        const businessDoc = {
          uid,
          companyName: String(details.companyName || displayName || 'My Business').slice(0, 135),
          industry: String(details.industry || 'Services').slice(0, 95),
          description: String(details.description || '').slice(0, 2000),
          website: String(details.website || '').slice(0, 290),
          country: String(details.country || 'India').slice(0, 75),
          state: String(details.state || 'Rajasthan').slice(0, 75),
          city: String(details.city || 'Jaipur').slice(0, 75),
          logoURL: '',
          size: String(details.size || '2-10'),
          createdAt,
          updatedAt: nowIso,
        };
        await queryRailway(
          `INSERT INTO railway_documents (collection_name, doc_id, owner_uid, data)
           VALUES ('businessProfiles', $1, $1, $2::jsonb)
           ON CONFLICT (collection_name, doc_id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`,
          [uid, JSON.stringify(businessDoc)]
        );
      }

      const prefsDoc = {
        userId: uid,
        newApplications: true,
        proposalUpdates: true,
        messages: true,
        followUpReminders: true,
        opportunityAlerts: true,
        updatedAt: nowIso,
      };
      await queryRailway(
        `INSERT INTO railway_documents (collection_name, doc_id, owner_uid, data)
         VALUES ('notificationPreferences', $1, $1, $2::jsonb)
         ON CONFLICT (collection_name, doc_id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`,
        [uid, JSON.stringify(prefsDoc)]
      );

      const ctx = await loadRailwayUserContext(uid);
      res.json(ctx);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed saving onboarding profile.',
      });
    }
  });

  app.delete('/api/auth/account', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    if (!req.user || req.user.provider !== 'railway') {
      res.status(400).json({ error: 'Not a Railway session.' });
      return;
    }
    try {
      const uid = req.user.uid;
      await queryRailway('DELETE FROM railway_documents WHERE owner_uid = $1 OR doc_id = $1', [uid]);
      await queryRailway('DELETE FROM railway_users WHERE uid = $1', [uid]);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Account deletion failed.' });
    }
  });

  // Public read only for published projects on public landing page
  app.get('/api/db/public/projects', async (_req: Request, res: Response) => {
    if (!isRailwayDbConfigured()) {
      res.json({ docs: [] });
      return;
    }
    try {
      const result = await queryRailway<DbDocRow>(
        `SELECT doc_id, data FROM railway_documents
         WHERE collection_name = 'projects' AND data->>'status' = 'Published'
         ORDER BY updated_at DESC LIMIT 24`
      );
      res.json({
        docs: result.rows.map((r) => ({ id: r.doc_id, data: r.data })),
      });
    } catch {
      res.json({ docs: [] });
    }
  });

  // Authenticated collection query
  app.get('/api/db/:collection', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const collection = String(req.params.collection || '');
    if (!ALL_COLLECTIONS.has(collection) || !req.user) {
      res.status(400).json({ error: 'Unsupported collection.' });
      return;
    }
    if (!isRailwayDbConfigured()) {
      res.json({ docs: [] });
      return;
    }
    try {
      const limitNum = Math.min(Math.max(Number(req.query.limit) || 200, 1), 500);
      let filters: Array<{ field: string; op: string; value: unknown }> = [];
      if (typeof req.query.filters === 'string' && req.query.filters) {
        try {
          const parsed = JSON.parse(req.query.filters);
          if (Array.isArray(parsed)) filters = parsed;
        } catch {
          // ignore malformed filter
        }
      }

      const result = await queryRailway<DbDocRow>(
        `SELECT doc_id, owner_uid, data, created_at, updated_at
         FROM railway_documents
         WHERE collection_name = $1
         ORDER BY updated_at DESC
         LIMIT 500`,
        [collection]
      );

      let allowedConvIds: Set<string> | null = null;
      if (collection === 'messages' && !req.user.isAdmin) {
        const convRes = await queryRailway<DbDocRow>(
          `SELECT doc_id, data FROM railway_documents WHERE collection_name = 'conversations'`
        );
        allowedConvIds = new Set(
          convRes.rows
            .filter((c) => canReadDoc('conversations', c.doc_id, c.data, req.user))
            .map((c) => c.doc_id)
        );
      }

      const authorized = result.rows
        .filter((row) => {
          if (allowedConvIds) {
            const convId = typeof row.data?.conversationId === 'string' ? row.data.conversationId : '';
            return row.data?.senderId === req.user!.uid || allowedConvIds.has(convId);
          }
          return canReadDoc(collection, row.doc_id, row.data, req.user);
        })
        .filter((row) =>
          filters.every((f) => {
            if (!f || typeof f.field !== 'string' || !/^[a-zA-Z0-9_]+$/.test(f.field)) return true;
            const val = row.data?.[f.field];
            if (f.op === '==') return val === f.value;
            if (f.op === 'array-contains') return Array.isArray(val) && val.includes(f.value);
            if (f.op === 'in' && Array.isArray(f.value)) return f.value.includes(val);
            return true;
          })
        )
        .slice(0, limitNum);

      res.json({
        docs: authorized.map((r) => ({ id: r.doc_id, data: r.data })),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Database query failed.' });
    }
  });

  app.get('/api/db/:collection/:docId', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const collection = String(req.params.collection || '');
    const docId = String(req.params.docId || '');
    if (!ALL_COLLECTIONS.has(collection) || !docId || !req.user) {
      res.status(400).json({ error: 'Invalid collection or document ID.' });
      return;
    }
    if (!isRailwayDbConfigured()) {
      res.json({ exists: false, id: docId, data: null });
      return;
    }
    try {
      const result = await queryRailway<DbDocRow>(
        `SELECT doc_id, owner_uid, data FROM railway_documents WHERE collection_name = $1 AND doc_id = $2`,
        [collection, docId]
      );
      if (result.rows.length === 0) {
        res.json({ exists: false, id: docId, data: null });
        return;
      }
      const row = result.rows[0];
      if (!canReadDoc(collection, row.doc_id, row.data, req.user)) {
        res.status(403).json({ error: 'Access denied.' });
        return;
      }
      res.json({ exists: true, id: row.doc_id, data: row.data });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed reading document.' });
    }
  });

  app.put('/api/db/:collection/:docId', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const collection = String(req.params.collection || '');
    const docId = String(req.params.docId || '');
    if (!ALL_COLLECTIONS.has(collection) || !docId || !req.user) {
      res.status(400).json({ error: 'Invalid collection or document ID.' });
      return;
    }
    try {
      const existingRes = await queryRailway<DbDocRow>(
        `SELECT doc_id, owner_uid, data FROM railway_documents WHERE collection_name = $1 AND doc_id = $2`,
        [collection, docId]
      );
      const existingData = existingRes.rows[0]?.data || null;
      const incomingRaw = resolveTimestamps(req.body?.data || {}) as Record<string, unknown>;
      const merge = Boolean(req.body?.merge);
      const nextData = merge && existingData ? { ...existingData, ...incomingRaw } : incomingRaw;

      if (!canWriteDoc(collection, docId, existingData, nextData, req.user)) {
        res.status(403).json({ error: 'Permission denied.' });
        return;
      }

      const ownerUid = getOwnerUid(collection, docId, nextData, req.user.uid);
      await queryRailway(
        `INSERT INTO railway_documents (collection_name, doc_id, owner_uid, data)
         VALUES ($1, $2, $3, $4::jsonb)
         ON CONFLICT (collection_name, doc_id) DO UPDATE
         SET owner_uid = EXCLUDED.owner_uid, data = EXCLUDED.data, updated_at = NOW()`,
        [collection, docId, ownerUid, JSON.stringify(nextData)]
      );

      res.json({ ok: true, id: docId, data: nextData });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed saving document.' });
    }
  });

  app.post('/api/db/:collection', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const collection = String(req.params.collection || '');
    if (!ALL_COLLECTIONS.has(collection) || !req.user) {
      res.status(400).json({ error: 'Unsupported collection.' });
      return;
    }
    try {
      const docId = crypto.randomUUID().replace(/-/g, '');
      const nextData = resolveTimestamps(req.body?.data || {}) as Record<string, unknown>;

      if (!canWriteDoc(collection, docId, null, nextData, req.user)) {
        res.status(403).json({ error: 'Permission denied.' });
        return;
      }

      const ownerUid = getOwnerUid(collection, docId, nextData, req.user.uid);
      await queryRailway(
        `INSERT INTO railway_documents (collection_name, doc_id, owner_uid, data)
         VALUES ($1, $2, $3, $4::jsonb)`,
        [collection, docId, ownerUid, JSON.stringify(nextData)]
      );

      res.status(201).json({ ok: true, id: docId, data: nextData });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed creating document.' });
    }
  });

  app.delete('/api/db/:collection/:docId', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const collection = String(req.params.collection || '');
    const docId = String(req.params.docId || '');
    if (!ALL_COLLECTIONS.has(collection) || !docId || !req.user) {
      res.status(400).json({ error: 'Invalid collection or document ID.' });
      return;
    }
    try {
      const existingRes = await queryRailway<DbDocRow>(
        `SELECT doc_id, owner_uid, data FROM railway_documents WHERE collection_name = $1 AND doc_id = $2`,
        [collection, docId]
      );
      if (existingRes.rows.length === 0) {
        res.json({ ok: true });
        return;
      }
      const existingData = existingRes.rows[0].data;
      if (!canWriteDoc(collection, docId, existingData, existingData, req.user)) {
        res.status(403).json({ error: 'Permission denied.' });
        return;
      }
      await queryRailway(
        `DELETE FROM railway_documents WHERE collection_name = $1 AND doc_id = $2`,
        [collection, docId]
      );
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed deleting document.' });
    }
  });
}
