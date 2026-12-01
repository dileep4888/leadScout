import * as firestore from 'firebase/firestore';
import { getRailwayToken } from './sessionToken';

type FilterOp = '==' | 'array-contains' | 'in' | string;

interface QueryConstraintSpec {
  kind: 'where' | 'orderBy' | 'limit';
  field?: string;
  op?: FilterOp;
  value?: unknown;
  direction?: 'asc' | 'desc';
  limitCount?: number;
}

export interface CloudDocSnapshot {
  id: string;
  exists: () => boolean;
  data: () => Record<string, any> | undefined;
}

export interface CloudQueryDocSnapshot {
  id: string;
  exists: () => boolean;
  data: () => Record<string, any>;
}

export interface CloudQuerySnapshot {
  docs: CloudQueryDocSnapshot[];
  empty: boolean;
  size: number;
}

export interface CloudCollectionRef {
  __isCloudCollection: true;
  path: string;
  collectionName: string;
  conversationId?: string;
  fsRef: firestore.CollectionReference<firestore.DocumentData>;
}

export interface CloudDocRef {
  __isCloudDoc: true;
  collectionName: string;
  docId: string;
  fsRef: firestore.DocumentReference<firestore.DocumentData>;
}

export interface CloudQuery {
  __isCloudQuery: true;
  collectionRef: CloudCollectionRef;
  constraints: QueryConstraintSpec[];
  fsQuery: firestore.Query<firestore.DocumentData>;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/;

function hydrateDates(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => hydrateDates(item));
  if (typeof value === 'string' && ISO_DATE_RE.test(value)) {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) {
      const box = new String(value) as String & { toDate?: () => Date; seconds?: number };
      box.toDate = () => parsed;
      box.seconds = Math.floor(parsed.getTime() / 1000);
      return box;
    }
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = hydrateDates(v);
    }
    return out;
  }
  return value;
}

const collectionSubscribers = new Map<string, Set<() => void>>();

function notifyCollection(collectionName: string) {
  const subs = collectionSubscribers.get(collectionName);
  if (subs) {
    for (const cb of subs) cb();
  }
}

async function rwFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const token = getRailwayToken();
  const headers = new Headers(options.headers || {});
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  const res = await fetch(url, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Database request failed (${res.status})`);
  }
  return data as T;
}

function isRailwayMode(): boolean {
  return Boolean(getRailwayToken());
}

export function serverTimestamp(): any {
  if (isRailwayMode()) {
    return { __railwayServerTimestamp: true };
  }
  return firestore.serverTimestamp();
}

export function collection(db: firestore.Firestore, ...pathSegments: string[]): CloudCollectionRef {
  const fsRef = (firestore.collection as (...args: any[]) => firestore.CollectionReference<firestore.DocumentData>)(
    db,
    ...pathSegments
  );
  let collectionName = pathSegments[0] || '';
  let conversationId: string | undefined;
  if (pathSegments.length === 3 && pathSegments[0] === 'conversations' && pathSegments[2] === 'messages') {
    collectionName = 'messages';
    conversationId = pathSegments[1];
  }
  return {
    __isCloudCollection: true,
    path: pathSegments.join('/'),
    collectionName,
    conversationId,
    fsRef,
  };
}

export function doc(dbOrCol: any, ...pathSegments: string[]): CloudDocRef {
  if (dbOrCol?.__isCloudCollection) {
    const fsRef = firestore.doc(dbOrCol.fsRef, ...pathSegments) as firestore.DocumentReference<firestore.DocumentData>;
    return {
      __isCloudDoc: true,
      collectionName: dbOrCol.collectionName,
      docId: pathSegments[0] || '',
      fsRef,
    };
  }
  const fsRef = (firestore.doc as (...args: any[]) => firestore.DocumentReference<firestore.DocumentData>)(
    dbOrCol,
    ...pathSegments
  );
  return {
    __isCloudDoc: true,
    collectionName: pathSegments[0] || '',
    docId: pathSegments[1] || '',
    fsRef,
  };
}

export function where(field: string, op: firestore.WhereFilterOp, value: unknown): QueryConstraintSpec {
  return { kind: 'where', field, op, value };
}

export function orderBy(field: string, direction: 'asc' | 'desc' = 'asc'): QueryConstraintSpec {
  return { kind: 'orderBy', field, direction };
}

export function limit(limitCount: number): QueryConstraintSpec {
  return { kind: 'limit', limitCount };
}

function toFsConstraints(constraints: QueryConstraintSpec[]): firestore.QueryConstraint[] {
  return constraints.map((c) => {
    if (c.kind === 'where') {
      return firestore.where(c.field!, c.op as firestore.WhereFilterOp, c.value);
    }
    if (c.kind === 'orderBy') {
      return firestore.orderBy(c.field!, c.direction || 'asc');
    }
    return firestore.limit(c.limitCount || 50);
  });
}

export function query(target: CloudCollectionRef | CloudQuery, ...constraints: QueryConstraintSpec[]): CloudQuery {
  const colRef: CloudCollectionRef = (target as CloudQuery).__isCloudQuery
    ? (target as CloudQuery).collectionRef
    : (target as CloudCollectionRef);
  const merged = (target as CloudQuery).__isCloudQuery
    ? [...(target as CloudQuery).constraints, ...constraints]
    : constraints;
  const fsBase = (target as CloudQuery).__isCloudQuery
    ? (target as CloudQuery).fsQuery
    : colRef.fsRef;
  const fsQuery = firestore.query(fsBase, ...toFsConstraints(constraints)) as firestore.Query<firestore.DocumentData>;
  return {
    __isCloudQuery: true,
    collectionRef: colRef,
    constraints: merged,
    fsQuery,
  };
}

function makeDocSnapshot(id: string, data: Record<string, unknown> | null): CloudDocSnapshot {
  const hydrated = data ? (hydrateDates(data) as Record<string, any>) : undefined;
  return {
    id,
    exists: () => Boolean(hydrated),
    data: () => hydrated,
  };
}

function makeQueryDocSnapshot(id: string, data: Record<string, unknown>): CloudQueryDocSnapshot {
  const hydrated = hydrateDates(data) as Record<string, any>;
  return {
    id,
    exists: () => true,
    data: () => hydrated,
  };
}

function sortAndLimitDocs(
  docs: Array<{ id: string; data: Record<string, unknown> }>,
  constraints: QueryConstraintSpec[]
) {
  let out = [...docs];
  const order = constraints.find((c) => c.kind === 'orderBy');
  if (order && order.field) {
    const field = order.field;
    const mult = order.direction === 'desc' ? -1 : 1;
    out.sort((a, b) => {
      const av = String(a.data?.[field] ?? '');
      const bv = String(b.data?.[field] ?? '');
      return av.localeCompare(bv) * mult;
    });
  }
  const lim = constraints.find((c) => c.kind === 'limit');
  if (lim && lim.limitCount) {
    out = out.slice(0, lim.limitCount);
  }
  return out;
}

async function fetchRailwayQueryDocs(target: CloudCollectionRef | CloudQuery): Promise<CloudQuerySnapshot> {
  const colRef = (target as CloudQuery).__isCloudQuery
    ? (target as CloudQuery).collectionRef
    : (target as CloudCollectionRef);
  const constraints = (target as CloudQuery).__isCloudQuery
    ? (target as CloudQuery).constraints
    : [];

  const filters = constraints
    .filter((c) => c.kind === 'where')
    .map((c) => ({ field: c.field!, op: c.op!, value: c.value }));

  if (colRef.conversationId) {
    filters.push({ field: 'conversationId', op: '==', value: colRef.conversationId });
  }

  const lim = constraints.find((c) => c.kind === 'limit')?.limitCount;
  const params = new URLSearchParams();
  if (filters.length > 0) params.set('filters', JSON.stringify(filters));
  if (lim) params.set('limit', String(lim));

  const url =
    colRef.collectionName === 'projects' &&
    !isRailwayMode() &&
    filters.some((f) => f.field === 'status' && f.value === 'Published')
      ? '/api/db/public/projects'
      : `/api/db/${encodeURIComponent(colRef.collectionName)}${params.toString() ? `?${params.toString()}` : ''}`;

  const res = await rwFetch<{ docs: Array<{ id: string; data: Record<string, unknown> }> }>(url);
  const sorted = sortAndLimitDocs(res.docs || [], constraints);
  return {
    docs: sorted.map((d) => makeQueryDocSnapshot(d.id, d.data || {})),
    empty: sorted.length === 0,
    size: sorted.length,
  };
}

export async function getDoc(ref: CloudDocRef | firestore.DocumentReference): Promise<CloudDocSnapshot> {
  if (!isRailwayMode()) {
    const snap = await firestore.getDoc((ref as CloudDocRef).__isCloudDoc ? (ref as CloudDocRef).fsRef : (ref as firestore.DocumentReference));
    return {
      id: snap.id,
      exists: () => snap.exists(),
      data: () => snap.data(),
    };
  }
  const docRef = ref as CloudDocRef;
  const res = await rwFetch<{ exists: boolean; id: string; data: Record<string, unknown> | null }>(
    `/api/db/${encodeURIComponent(docRef.collectionName)}/${encodeURIComponent(docRef.docId)}`
  );
  return makeDocSnapshot(res.id || docRef.docId, res.exists ? res.data : null);
}

export async function getDocs(target: CloudCollectionRef | CloudQuery | firestore.Query): Promise<CloudQuerySnapshot> {
  if (!isRailwayMode()) {
    const fsTarget = (target as CloudQuery).__isCloudQuery
      ? (target as CloudQuery).fsQuery
      : (target as CloudCollectionRef).__isCloudCollection
        ? (target as CloudCollectionRef).fsRef
        : (target as firestore.Query);
    try {
      const snap = await firestore.getDocs(fsTarget);
      if (snap.docs.length > 0) {
        return {
          docs: snap.docs.map((d) => ({ id: d.id, exists: () => d.exists(), data: () => d.data() })),
          empty: snap.empty,
          size: snap.size,
        };
      }
    } catch (err) {
      if ((target as CloudCollectionRef)?.__isCloudCollection && (target as CloudCollectionRef).collectionName === 'projects') {
        return fetchRailwayQueryDocs(target as CloudCollectionRef);
      }
      throw err;
    }
    const snap = await firestore.getDocs(fsTarget);
    return {
      docs: snap.docs.map((d) => ({ id: d.id, exists: () => d.exists(), data: () => d.data() })),
      empty: snap.empty,
      size: snap.size,
    };
  }
  return fetchRailwayQueryDocs(target as CloudCollectionRef | CloudQuery);
}

export async function setDoc(
  ref: CloudDocRef | firestore.DocumentReference,
  data: Record<string, any>,
  options?: { merge?: boolean }
): Promise<void> {
  if (!isRailwayMode()) {
    return firestore.setDoc(
      (ref as CloudDocRef).__isCloudDoc ? (ref as CloudDocRef).fsRef : (ref as firestore.DocumentReference),
      data,
      options as any
    );
  }
  const docRef = ref as CloudDocRef;
  await rwFetch(
    `/api/db/${encodeURIComponent(docRef.collectionName)}/${encodeURIComponent(docRef.docId)}`,
    {
      method: 'PUT',
      body: JSON.stringify({ data, merge: Boolean(options?.merge) }),
    }
  );
  notifyCollection(docRef.collectionName);
}

export async function updateDoc(
  ref: CloudDocRef | firestore.DocumentReference,
  data: Record<string, any>
): Promise<void> {
  if (!isRailwayMode()) {
    return firestore.updateDoc(
      (ref as CloudDocRef).__isCloudDoc ? (ref as CloudDocRef).fsRef : (ref as firestore.DocumentReference),
      data
    );
  }
  const docRef = ref as CloudDocRef;
  await rwFetch(
    `/api/db/${encodeURIComponent(docRef.collectionName)}/${encodeURIComponent(docRef.docId)}`,
    {
      method: 'PUT',
      body: JSON.stringify({ data, merge: true }),
    }
  );
  notifyCollection(docRef.collectionName);
}

export async function deleteDoc(ref: CloudDocRef | firestore.DocumentReference): Promise<void> {
  if (!isRailwayMode()) {
    return firestore.deleteDoc(
      (ref as CloudDocRef).__isCloudDoc ? (ref as CloudDocRef).fsRef : (ref as firestore.DocumentReference)
    );
  }
  const docRef = ref as CloudDocRef;
  await rwFetch(
    `/api/db/${encodeURIComponent(docRef.collectionName)}/${encodeURIComponent(docRef.docId)}`,
    { method: 'DELETE' }
  );
  notifyCollection(docRef.collectionName);
}

export async function addDoc(
  col: CloudCollectionRef | firestore.CollectionReference,
  data: Record<string, any>
): Promise<{ id: string }> {
  if (!isRailwayMode()) {
    return firestore.addDoc(
      (col as CloudCollectionRef).__isCloudCollection
        ? (col as CloudCollectionRef).fsRef
        : (col as firestore.CollectionReference),
      data
    );
  }
  const colRef = col as CloudCollectionRef;
  const payload = colRef.conversationId
    ? { ...data, conversationId: colRef.conversationId }
    : data;
  const res = await rwFetch<{ id: string }>(
    `/api/db/${encodeURIComponent(colRef.collectionName)}`,
    {
      method: 'POST',
      body: JSON.stringify({ data: payload }),
    }
  );
  notifyCollection(colRef.collectionName);
  return { id: res.id };
}

export function onSnapshot(
  target: CloudDocRef | firestore.DocumentReference,
  onNext: (snapshot: CloudDocSnapshot) => void,
  onError?: (err: Error) => void
): () => void;
export function onSnapshot(
  target: CloudCollectionRef | CloudQuery | firestore.Query,
  onNext: (snapshot: CloudQuerySnapshot) => void,
  onError?: (err: Error) => void
): () => void;
export function onSnapshot(
  target: CloudDocRef | CloudCollectionRef | CloudQuery | firestore.DocumentReference | firestore.Query,
  onNext: (snapshot: any) => void,
  onError?: (err: Error) => void
): () => void {
  const isDocTarget = Boolean((target as CloudDocRef)?.__isCloudDoc);
  if (!isRailwayMode()) {
    if (isDocTarget) {
      return firestore.onSnapshot(
        (target as CloudDocRef).fsRef,
        (snap: firestore.DocumentSnapshot<firestore.DocumentData>) =>
          onNext({
            id: snap.id,
            exists: () => snap.exists(),
            data: () => snap.data(),
          }),
        onError as any
      );
    }
    const fsTarget = (target as CloudQuery).__isCloudQuery
      ? (target as CloudQuery).fsQuery
      : (target as CloudCollectionRef).__isCloudCollection
        ? (target as CloudCollectionRef).fsRef
        : (target as firestore.Query<firestore.DocumentData>);
    return firestore.onSnapshot(
      fsTarget,
      (snap: firestore.QuerySnapshot<firestore.DocumentData>) =>
        onNext({
          docs: snap.docs.map((d: firestore.QueryDocumentSnapshot<firestore.DocumentData>) => ({
            id: d.id,
            exists: () => d.exists(),
            data: () => d.data(),
          })),
          empty: snap.empty,
          size: snap.size,
        }),
      onError as any
    );
  }

  if (isDocTarget) {
    const docRef = target as CloudDocRef;
    let active = true;
    const runDocFetch = async () => {
      if (!active) return;
      try {
        const snap = await getDoc(docRef);
        if (active) onNext(snap);
      } catch (err) {
        if (active && onError) {
          onError(err instanceof Error ? err : new Error('Failed loading document'));
        }
      }
    };
    void runDocFetch();
    let subs = collectionSubscribers.get(docRef.collectionName);
    if (!subs) {
      subs = new Set();
      collectionSubscribers.set(docRef.collectionName, subs);
    }
    subs.add(runDocFetch);
    const timer = window.setInterval(runDocFetch, 15000);
    return () => {
      active = false;
      window.clearInterval(timer);
      subs?.delete(runDocFetch);
    };
  }

  const colRef: CloudCollectionRef = (target as CloudQuery).__isCloudQuery
    ? (target as CloudQuery).collectionRef
    : (target as CloudCollectionRef);
  let active = true;

  const runFetch = async () => {
    if (!active) return;
    try {
      const snap = await fetchRailwayQueryDocs(target as CloudCollectionRef | CloudQuery);
      if (active) onNext(snap);
    } catch (err) {
      if (active && onError) {
        onError(err instanceof Error ? err : new Error('Failed loading data'));
      }
    }
  };

  void runFetch();

  let subs = collectionSubscribers.get(colRef.collectionName);
  if (!subs) {
    subs = new Set();
    collectionSubscribers.set(colRef.collectionName, subs);
  }
  subs.add(runFetch);

  const timer = window.setInterval(runFetch, 15000);

  return () => {
    active = false;
    window.clearInterval(timer);
    subs?.delete(runFetch);
  };
}
