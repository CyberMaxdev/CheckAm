import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { eq, sql } from 'drizzle-orm';
import { adminAuth } from '../lib/firebase-admin.ts';
import { db } from '../db/index.ts';
import { organizations, users } from '../db/schema.ts';

export interface AppUserRecord {
  id: string;
  uid: string;
  orgId: string | null;
  role: string;
  email: string;
  displayName: string | null;
}

export interface AuthRequest extends Request {
  firebaseUser?: DecodedIdToken;
  appUser?: AppUserRecord;
}

export async function syncFirebaseUser(decoded: DecodedIdToken): Promise<AppUserRecord> {
  const email = decoded.email ?? `${decoded.uid}@unknown.local`;
  const displayName = decoded.name ?? email.split('@')[0];

  const existing = await db
    .select({
      id: users.id,
      uid: users.uid,
      orgId: users.orgId,
      role: users.role,
      email: users.email,
      displayName: users.displayName,
    })
    .from(users)
    .where(eq(users.uid, decoded.uid))
    .limit(1);

  if (existing[0]) {
    if (existing[0].email !== email || existing[0].displayName !== displayName) {
      const updated = await db
        .update(users)
        .set({ email, displayName })
        .where(eq(users.uid, decoded.uid))
        .returning({
          id: users.id,
          uid: users.uid,
          orgId: users.orgId,
          role: users.role,
          email: users.email,
          displayName: users.displayName,
        });
      return updated[0];
    }
    return existing[0];
  }

  // Assign default pilot organization on first sign-in so demo manufacturer/regulator teams can operate
  const [pilotOrg] = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.type, 'manufacturer'))
    .limit(1);

  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(users)
    .where(eq(users.role, 'manufacturer_admin'));

  const defaultRole = count === 0 ? 'manufacturer_admin' : 'manufacturer_analyst';

  const inserted = await db
    .insert(users)
    .values({
      uid: decoded.uid,
      email,
      displayName,
      orgId: pilotOrg?.id ?? null,
      role: defaultRole,
      status: 'active',
    })
    .onConflictDoUpdate({
      target: users.uid,
      set: { email, displayName },
    })
    .returning({
      id: users.id,
      uid: users.uid,
      orgId: users.orgId,
      role: users.role,
      email: users.email,
      displayName: users.displayName,
    });

  return inserted[0];
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized: Missing sign-in token.' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Unauthorized: Empty sign-in token.' });
    return;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.firebaseUser = decoded;
    req.appUser = await syncFirebaseUser(decoded);
    next();
  } catch (error) {
    console.error('Auth token verification failed:', error);
    res.status(401).json({ error: 'Unauthorized: Invalid or expired session.' });
  }
};

export const requireRoles = (...allowedRoles: string[]) => {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.appUser) {
      res.status(401).json({ error: 'Unauthorized: Authentication required.' });
      return;
    }
    if (!allowedRoles.includes(req.appUser.role)) {
      res.status(403).json({ error: 'Forbidden: Insufficient permissions for this view.' });
      return;
    }
    next();
  };
};
