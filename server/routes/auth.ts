import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { createHash, randomBytes } from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import { getDatabase, queryOne } from '../db/database.js';
import { generateToken, authMiddleware, requirePermission, setFileSession, type AuthRequest, type AuthUser } from '../middleware/auth.js';
import { sendEmail, sendInviteEmail } from '../utils/email.js';

const router = Router();

interface Profile {
  id: string;
  email: string;
  password_hash: string | null;
  full_name: string | null;
  is_active: number;
}

const INITIAL_OWNER_ID = '00000000-0000-0000-0000-000000000001';
const INVITE_TOKEN_TTL_MS = 72 * 60 * 60 * 1000;
const RESET_TOKEN_TTL_MS = 30 * 60 * 1000;
const emailAddress = z.string().trim().email().toLowerCase();
const recoveryEmail = z.string().trim().toLowerCase().pipe(z.union([emailAddress, z.literal('admin@localhost')]));
const fullName = z.string().trim().optional();
const linkToken = z.string().regex(/^[a-f0-9]{64}$/);
const passwordForNewMember = z.string().min(8);

function isOwner(id: string) {
  return !!queryOne('SELECT 1 FROM user_roles WHERE user_id = ? AND role_id = ?', [id, 'role-owner']).data;
}

function digest(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

function sendSession(res: Response, { id, email, full_name }: AuthUser) {
  const user = { id, email, full_name };
  const token = generateToken(user);
  setFileSession(res, token);
  res.json({ token, user });
}

router.post('/first-run', (_req, res) => {
  const owner = queryOne<{ email: string }>(
    'SELECT email FROM profiles WHERE id = ? AND password_hash IS NULL AND is_active = 1',
    [INITIAL_OWNER_ID],
  );
  if (owner.error) {
    res.status(500).json({ error: 'Database error' });
    return;
  }
  const firstRun = !!owner.data && isOwner(INITIAL_OWNER_ID);
  res.json({ firstRun, ...(firstRun ? { email: owner.data!.email } : {}) });
});

// Login
router.post('/login', async (req: Request, res: Response) => {
  const { email, password } = req.body ?? {};

  if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
    res.status(400).json({ error: 'Email and password are required' });
    return;
  }

  const result = queryOne<Profile>(
    'SELECT id, email, password_hash, full_name, is_active FROM profiles WHERE email = ?',
    [email.trim().toLowerCase()]
  );

  if (result.error) {
    res.status(500).json({ error: 'Database error' });
    return;
  }

  if (!result.data) {
    res.status(401).json({ error: 'Invalid credentials' });
    return;
  }

  const user = result.data;

  if (!user.is_active) {
    res.status(401).json({ error: 'Account is disabled' });
    return;
  }

  if (user.password_hash === null) {
    if (user.id !== INITIAL_OWNER_ID || !isOwner(user.id)) {
      res.status(401).json({ error: 'Account not activated. Use your invitation link to set a password.' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'Choose an owner password of at least 8 characters.' });
      return;
    }
    const hash = await bcrypt.hash(password, 10);
    const claimed = getDatabase().prepare(`
      UPDATE profiles SET password_hash = ?, updated_at = datetime('now')
      WHERE id = ? AND password_hash IS NULL AND is_active = 1
        AND EXISTS (SELECT 1 FROM user_roles WHERE user_id = profiles.id AND role_id = 'role-owner')
    `).run(hash, user.id);
    if (!claimed.changes) {
      res.status(409).json({ error: 'The owner account is already set up. Sign in to continue.' });
      return;
    }
  } else if (!(await bcrypt.compare(password, user.password_hash))) {
    res.status(401).json({ error: 'Invalid credentials' });
    return;
  }

  sendSession(res, user);
});

// Get current session
router.get('/session', authMiddleware, (req: AuthRequest, res: Response) => {
  setFileSession(res, req.headers.authorization.substring(7));
  res.json({ user: req.user });
});

// The UI also removes the API bearer token on sign-out.
router.post('/logout', (_req, res) => {
  setFileSession(res);
  res.json({ success: true });
});

// Change password
router.post('/change-password', authMiddleware, async (req: AuthRequest, res: Response) => {
  const { currentPassword, newPassword } = req.body ?? {};

  if (typeof currentPassword !== 'string' || typeof newPassword !== 'string' || !currentPassword || !newPassword) {
    res.status(400).json({ error: 'Current and new passwords are required' });
    return;
  }

  if (newPassword.length < 8) {
    res.status(400).json({ error: 'Password must be at least 8 characters' });
    return;
  }

  const result = queryOne<{ password_hash: string | null; email: string }>(
    'SELECT password_hash, email FROM profiles WHERE id = ?',
    [req.user!.id]
  );

  if (result.error || !result.data) {
    res.status(500).json({ error: 'Database error' });
    return;
  }

  const { password_hash, email } = result.data;
  if (!password_hash || !(await bcrypt.compare(currentPassword, password_hash))) {
    res.status(400).json({ error: 'Current password is incorrect' });
    return;
  }

  const hash = await bcrypt.hash(newPassword, 10);
  const db = getDatabase();
  const changed = db.transaction(() => {
    const { changes } = db.prepare(`
      UPDATE profiles SET password_hash = ?, updated_at = datetime('now')
      WHERE id = ? AND password_hash = ? AND is_active = 1
    `).run(hash, req.user!.id, password_hash);
    if (changes) db.prepare("DELETE FROM account_links WHERE email = ? AND purpose = 'reset'").run(email);
    return changes !== 0;
  })();
  if (!changed) {
    res.status(409).json({ error: 'The account changed. Please try again.' });
    return;
  }

  res.json({ success: true });
});

function accountUrl(path: 'signup' | 'reset-password', token: string) {
  const base = process.env.APP_URL?.replace(/\/+$/, '') || 'http://localhost:8080';
  return `${base}/${path}?token=${token}`;
}

const memberSchema = z.object({
  email: emailAddress,
  full_name: fullName,
  role_id: z.string().min(1).optional(),
});

function createMember(input: z.infer<typeof memberSchema>, actorId: string, hash: string | null, reissue = false) {
  const { email, full_name, role_id } = input;
  const db = getDatabase();
  const user = { id: uuidv4(), email, full_name: full_name || null };
  const token = hash ? null : randomBytes(32).toString('hex');
  const expires = token ? new Date(Date.now() + INVITE_TOKEN_TTL_MS).toISOString() : null;

  return db.transaction(() => {
    if (role_id === 'role-owner' && !isOwner(actorId)) {
      return { status: 403, error: 'Only an owner can assign the owner role.' } as const;
    }
    if (role_id && !db.prepare('SELECT 1 FROM roles WHERE id = ?').get(role_id)) {
      return { status: 400, error: 'Choose a valid role.' } as const;
    }
    const existing = db.prepare(`
      SELECT id, email, full_name FROM profiles WHERE email = ?
    `).get(email) as AuthUser | undefined;
    if (existing) {
      if (reissue && token && existing.id !== INITIAL_OWNER_ID) {
        if (isOwner(existing.id) && !isOwner(actorId)) {
          return { status: 403, error: 'Only an owner can reissue an owner invitation.' } as const;
        }
        // Keep the existing role; reissuing a lost or expired link should not change access.
        const updated = db.prepare(`
          UPDATE profiles SET invite_token = ?, invite_expires_at = ?
          WHERE id = ? AND is_active = 1 AND password_hash IS NULL
        `).run(`sha256:${digest(token)}`, expires, existing.id);
        if (updated.changes) return { user: existing, token };
      }
      return { status: 409, error: 'That person is already on the team.' } as const;
    }
    db.prepare(`
      INSERT INTO profiles (id, email, password_hash, full_name, is_active, invite_token, invite_expires_at)
      VALUES (?, ?, ?, ?, 1, ?, ?)
    `).run(user.id, email, hash, user.full_name, token ? `sha256:${digest(token)}` : null, expires);
    if (role_id) {
      db.prepare('INSERT INTO user_roles (id, user_id, role_id) VALUES (?, ?, ?)').run(uuidv4(), user.id, role_id);
    }
    db.prepare('DELETE FROM account_links WHERE email = ?').run(email);
    return { user, token };
  }).immediate();
}

router.post('/users', authMiddleware, requirePermission('team', 'write'), async (req: AuthRequest, res) => {
  const input = memberSchema.extend({ password: passwordForNewMember.nullish() }).safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ error: 'Enter a valid email and use at least 8 characters if supplying a password.' });
    return;
  }

  const hash = input.data.password ? await bcrypt.hash(input.data.password, 10) : null;
  const member = createMember(input.data, req.user!.id, hash);
  if ('error' in member) {
    res.status(member.status).json({ error: member.error });
    return;
  }
  res.json({ user: member.user, ...(member.token ? { invite_token: member.token } : {}) });
});

router.post('/invite', authMiddleware, requirePermission('team', 'write'), async (req: AuthRequest, res) => {
  const input = memberSchema.extend({ role_id: z.string().min(1).default('role-staff') }).safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ error: 'Enter a valid email and role.' });
    return;
  }

  const member = createMember(input.data, req.user!.id, null, true);
  if ('error' in member) {
    res.status(member.status).json({ error: member.error });
    return;
  }
  const url = accountUrl('signup', member.token!);
  const company = queryOne<{ name: string }>('SELECT name FROM company_settings LIMIT 1').data;
  const inviter = req.user!.full_name || req.user!.email;
  let emailed = false;
  if (process.env.SMTP_HOST) {
    try {
      emailed = (await sendInviteEmail(member.user.email, inviter, company?.name || 'WattleDesk', url)).success;
    } catch (error) {
      console.error('Could not email invitation:', error);
    }
  }
  res.json({
    success: true,
    user: member.user,
    invite_token: member.token,
    invite_url: process.env.APP_URL ? url : undefined,
    emailed,
  });
});

router.post('/recover', async (req, res) => {
  const input = recoveryEmail.safeParse(req.body?.email);
  if (!input.success) {
    res.status(400).json({ error: 'Enter a valid email.' });
    return;
  }
  if (!process.env.SMTP_HOST) {
    res.status(503).json({ error: 'Email is not configured. Contact your workspace owner to restore access.' });
    return;
  }

  const email = input.data;
  const db = getDatabase();
  // Pending invitations, including the uninitialized owner, cannot be activated by recovery.
  const profile = db.prepare('SELECT 1 FROM profiles WHERE email = ? AND is_active = 1 AND password_hash IS NOT NULL').get(email);
  if (profile) {
    const token = randomBytes(32).toString('hex');
    db.prepare(`
      INSERT OR REPLACE INTO account_links (digest, email, purpose, expires_at) VALUES (?, ?, 'reset', ?)
    `).run(digest(token), email, Date.now() + RESET_TOKEN_TTL_MS);
    const url = accountUrl('reset-password', token);
    await sendEmail({ to: email, subject: 'Reset your WattleDesk password', text: `Choose a new password within 30 minutes: ${url}` });
  }
  res.json({ success: true });
});

function redeemAccountLink(key: string, hash: string, purpose?: 'invite' | 'reset', name?: string) {
  const db = getDatabase();
  return db.transaction(() => {
    const link = db.prepare(`
      SELECT purpose, role_id, email FROM account_links
      WHERE digest = ? AND expires_at > ? AND purpose = coalesce(?, purpose)
    `).get(key, Date.now(), purpose ?? null) as { purpose: 'invite' | 'reset'; role_id: string; email: string } | undefined;
    if (!link) return;

    let user: AuthUser;
    if (link.purpose === 'invite') {
      // Older redesign invitations create the member only when accepted.
      if (db.prepare('SELECT 1 FROM profiles WHERE email = ?').get(link.email)) return;
      user = { id: uuidv4(), email: link.email, full_name: name || null };
      db.prepare('INSERT INTO profiles (id, email, full_name, password_hash) VALUES (?, ?, ?, ?)')
        .run(user.id, user.email, user.full_name, hash);
      db.prepare('INSERT INTO user_roles (id, user_id, role_id) VALUES (?, ?, ?)').run(uuidv4(), user.id, link.role_id);
    } else {
      const profile = db.prepare(`
        UPDATE profiles SET password_hash = ?, updated_at = datetime('now')
        WHERE email = ? AND is_active = 1 AND password_hash IS NOT NULL
        RETURNING id, email, full_name
      `).get(hash, link.email) as AuthUser | undefined;
      if (!profile) return;
      user = profile;
    }
    db.prepare('DELETE FROM account_links WHERE digest = ?').run(key);
    return user;
  }).immediate();
}

router.post('/accept-invite', async (req, res) => {
  const input = z.object({ token: linkToken, password: z.string().min(6), full_name: fullName }).safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ error: 'Check your invitation link and use at least 6 characters.' });
    return;
  }

  const { token, password, full_name } = input.data;
  const key = digest(token);
  const db = getDatabase();
  const hash = await bcrypt.hash(password, 10);
  const user = db.prepare(`
    UPDATE profiles SET
      password_hash = ?, full_name = coalesce(?, full_name), invite_token = NULL,
      invite_expires_at = NULL, updated_at = datetime('now')
    WHERE invite_token IN (?, ?) AND julianday(invite_expires_at) > julianday('now')
      AND password_hash IS NULL AND is_active = 1 AND id != ?
    RETURNING id, email, full_name
  `).get(hash, full_name || null, `sha256:${key}`, token, INITIAL_OWNER_ID) as AuthUser | undefined;
  const activated = user ?? (password.length >= 8 ? redeemAccountLink(key, hash, 'invite', full_name) : undefined);
  if (!activated) {
    res.status(400).json({ error: 'Invalid or expired invitation' });
    return;
  }
  sendSession(res, activated);
});

router.post('/accept', async (req, res) => {
  const input = z.object({
    token: linkToken,
    password: passwordForNewMember,
    purpose: z.enum(['invite', 'reset']).optional(),
    full_name: fullName,
  }).safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ error: 'Check your link and use at least 8 characters.' });
    return;
  }
  const { token, password, purpose, full_name } = input.data;
  const hash = await bcrypt.hash(password, 10);
  const user = redeemAccountLink(digest(token), hash, purpose, full_name);
  if (!user) {
    res.status(400).json({ error: 'Link expired or already used. Request a new link.' });
    return;
  }
  res.json({ email: user.email });
});

router.post('/role', authMiddleware, requirePermission('team', 'write'), (req: AuthRequest, res) => {
  const { user_id, role_id } = req.body ?? {};
  const db = getDatabase();
  if (typeof user_id !== 'string' || typeof role_id !== 'string' || !db.prepare('SELECT 1 FROM roles WHERE id = ?').get(role_id)) {
    res.status(400).json({ error: 'Choose a valid user and role.' });
    return;
  }
  if (user_id === req.user!.id || (!isOwner(req.user!.id) && (role_id === 'role-owner' || isOwner(user_id)))) {
    res.status(403).json({ error: 'This role cannot be changed.' });
    return;
  }
  if (!db.prepare('SELECT 1 FROM profiles WHERE id = ?').get(user_id)) {
    res.status(404).json({ error: 'Member not found.' });
    return;
  }
  db.transaction(() => {
    db.prepare('DELETE FROM user_roles WHERE user_id = ? AND role_id != ?').run(user_id, role_id);
    db.prepare(`
      INSERT INTO user_roles (id, user_id, role_id) VALUES (?, ?, ?) ON CONFLICT (user_id, role_id) DO NOTHING
    `).run(uuidv4(), user_id, role_id);
  })();
  res.json({ success: true });
});

// Create API key (server-side key generation)
router.post('/api-keys', authMiddleware, requirePermission('settings','write'), async (req: AuthRequest, res: Response) => {
  if (!isOwner(req.user!.id)) return void res.sendStatus(403);
  const input = z.object({
    name: z.string().trim().min(1),
    scopes: z.array(z.string().min(1)).min(1).default(['*']),
    expires_at: z.string().datetime().nullish(),
    user_id: z.string().optional(),
  }).safeParse(req.body);
  if (!input.success) return void res.status(400).json({error:'Choose a name, scope and valid expiration.'});
  const { name, scopes, expires_at, user_id } = input.data;

  // Generate a secure random key
  const prefix = 'sk_live_';
  const randomPart = randomBytes(24).toString('base64url');
  const rawKey = prefix + randomPart;

  // Hash the key for storage
  const keyHash = createHash('sha256').update(rawKey).digest('hex');
  const keyPrefix = rawKey.substring(0, 12);

  const id = uuidv4();
  const keyUserId = user_id || req.user!.id;

  try {
    getDatabase().prepare(
      `INSERT INTO api_keys (id, name, key_hash, key_prefix, scopes, expires_at, user_id, created_by, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`
    ).run(id, name, keyHash, keyPrefix, JSON.stringify(scopes), expires_at || null, keyUserId, req.user!.id);

    // Return the raw key - this is the only time it will be shown
    res.json({
      id,
      name,
      key: rawKey,
      key_prefix: keyPrefix,
      scopes,
      expires_at: expires_at || null,
      user_id: keyUserId
    });
  } catch {
    res.status(500).json({ error: 'Failed to create API key' });
  }
});

export default router;
