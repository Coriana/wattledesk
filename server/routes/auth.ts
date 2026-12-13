import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { createHash, randomBytes } from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import { getDatabase, queryOne, execute } from '../db/database.js';
import { generateToken, authMiddleware, requirePermission, setFileSession, type AuthRequest } from '../middleware/auth.js';
import { sendEmail, sendInviteEmail } from '../utils/email.js';
import { z } from 'zod';

const router = Router();

interface Profile {
  id: string;
  email: string;
  password_hash: string | null;
  full_name: string | null;
  is_active: number;
}

const initialOwner = '00000000-0000-0000-0000-000000000001';
router.post('/first-run',(_req,res)=>{
  const owner = queryOne('SELECT 1 FROM profiles WHERE id=? AND password_hash IS NULL AND is_active=1',[initialOwner]);
  res.json({firstRun:!!owner.data});
});

// Login
router.post('/login', async (req: Request, res: Response) => {
  const { email, password } = req.body;

  if (typeof email!=='string' || typeof password!=='string' || !email || !password) {
    res.status(400).json({ error: 'Email and password are required' });
    return;
  }

  const result = queryOne<Profile>(
    'SELECT id, email, password_hash, full_name, is_active FROM profiles WHERE email = ?',
    [email.toLowerCase()]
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

  if (!user.password_hash) {
    if (user.id!==initialOwner || password.length<8) {
      return void res.status(400).json({error:'Choose an owner password of at least 8 characters.'});
    }
    const hash = await bcrypt.hash(password, 10);
    const claimed = getDatabase().prepare('UPDATE profiles SET password_hash=? WHERE id=? AND password_hash IS NULL').run(hash,user.id);
    if (!claimed.changes) return void res.status(409).json({error:'The owner account is already set up. Sign in to continue.'});
  } else {
    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      res.status(401).json({ error: 'Invalid credentials' });
      return;
    }
  }

  const token = generateToken({
    id: user.id,
    email: user.email,
    full_name: user.full_name
  });

  setFileSession(res, token);
  res.json({
    token,
    user: {
      id: user.id,
      email: user.email,
      full_name: user.full_name
    }
  });
});

// Get current session
router.get('/session', authMiddleware, (req: AuthRequest, res: Response) => {
  setFileSession(res, req.headers.authorization.substring(7));
  res.json({ user: req.user });
});

// The UI also removes the API bearer token on sign-out.
router.post('/logout', (req: Request, res: Response) => {
  setFileSession(res);
  res.json({ success: true });
});

// Change password
router.post('/change-password', authMiddleware, async (req: AuthRequest, res: Response) => {
  const { currentPassword, newPassword } = req.body;

  if (!currentPassword || !newPassword) {
    res.status(400).json({ error: 'Current and new passwords are required' });
    return;
  }

  if (typeof currentPassword !== 'string' || typeof newPassword !== 'string' || newPassword.length < 8) {
    res.status(400).json({ error: 'Password must be at least 8 characters' });
    return;
  }

  const result = queryOne<Profile>(
    'SELECT id, password_hash FROM profiles WHERE id = ?',
    [req.user!.id]
  );

  if (result.error || !result.data) {
    res.status(500).json({ error: 'Database error' });
    return;
  }

  if (result.data.password_hash) {
    const valid = await bcrypt.compare(currentPassword, result.data.password_hash);
    if (!valid) {
      res.status(401).json({ error: 'Current password is incorrect' });
      return;
    }
  }

  const hash = await bcrypt.hash(newPassword, 10);
  execute("UPDATE profiles SET password_hash = ?, updated_at = datetime('now') WHERE id = ?", [hash, req.user!.id]);

  res.json({ success: true });
});

const isOwner = (id:string) => !!getDatabase().prepare("SELECT 1 FROM user_roles WHERE user_id=? AND role_id='role-owner'").get(id);
const digest = (token:string) => createHash('sha256').update(token).digest('hex');
const emailAddress = z.string().trim().email().toLowerCase();

function issueLink(email:string,purpose:'reset'|'invite',roleId?:string) {
  const token = randomBytes(32).toString('hex');
  const expires = Date.now() + (purpose==='invite'?48*60:30)*60000;
  getDatabase().prepare('INSERT OR REPLACE INTO account_links(digest,email,purpose,role_id,expires_at) VALUES(?,?,?,?,?)')
    .run(digest(token),email,purpose,roleId ?? null,expires);
  return `${process.env.APP_URL?.replace(/\/$/,'') || 'http://localhost:8080'}/${purpose==='invite'?'signup':'reset-password'}?token=${token}`;
}

router.post('/invite',authMiddleware,requirePermission('team','write'),async(req:AuthRequest,res)=>{
  const input = z.object({email:emailAddress,role_id:z.string().default('role-staff')}).safeParse(req.body);
  if (!input.success) return void res.status(400).json({error:'Enter an email and a role.'});
  const {email,role_id} = input.data;
  const db = getDatabase();
  if (role_id==='role-owner' && !isOwner(req.user!.id)) return void res.sendStatus(403);
  if (!db.prepare('SELECT 1 FROM roles WHERE id=?').get(role_id)) return void res.status(400).json({error:'Choose a valid role.'});
  if (db.prepare('SELECT 1 FROM profiles WHERE email=?').get(email)) return void res.status(409).json({error:'That person is already on the team.'});
  const company = db.prepare('SELECT name FROM company_settings LIMIT 1').get() as {name:string};
  const url = issueLink(email,'invite',role_id);
  const result = await sendInviteEmail(email,req.user!.full_name || req.user!.email,company.name,url);
  if (!result.success) return void res.status(503).json({error:`${result.error}. Create a member with a password instead.`});
  res.json({success:true});
});

router.post('/recover',async(req,res)=>{
  const input = emailAddress.safeParse(req.body.email);
  if (!input.success) return void res.status(400).json({error:'Enter a valid email.'});
  if (!process.env.SMTP_HOST) return void res.status(503).json({error:'Email is not configured. Contact your workspace owner to restore access.'});
  const email = input.data;
  if (getDatabase().prepare('SELECT 1 FROM profiles WHERE email=? AND is_active=1').get(email)) {
    const url = issueLink(email,'reset');
    await sendEmail({to:email,subject:'Reset your Client Flow password',text:`Choose a new password within 30 minutes: ${url}`});
  }
  res.json({success:true});
});

router.post('/accept',async(req,res)=>{
  const input = z.object({token:z.string().length(64),password:z.string().min(8),full_name:z.string().trim().optional()}).safeParse(req.body);
  if (!input.success) return void res.status(400).json({error:'Check your link and use at least 8 characters.'});
  const db = getDatabase();
  const key = digest(input.data.token);
  const link = db.prepare('SELECT * FROM account_links WHERE digest=? AND expires_at>?').get(key,Date.now()) as {purpose:string;role_id:string;email:string};
  if (!link) return void res.status(400).json({error:'Link expired or already used. Request a new link.'});
  const hash = await bcrypt.hash(input.data.password,10);
  const accept = db.transaction(()=>{
    if (!db.prepare('DELETE FROM account_links WHERE digest=? AND expires_at>?').run(key,Date.now()).changes) throw new Error('Link expired');
    if (link.purpose==='invite') {
      const id = uuidv4();
      db.prepare('INSERT INTO profiles(id,email,full_name,password_hash) VALUES(?,?,?,?)').run(id,link.email,input.data.full_name || null,hash);
      db.prepare('INSERT INTO user_roles(id,user_id,role_id) VALUES(?,?,?)').run(uuidv4(),id,link.role_id);
    } else {
      if (!db.prepare('UPDATE profiles SET password_hash=? WHERE email=? AND is_active=1').run(hash,link.email).changes) throw new Error('Account unavailable');
    }
  });
  try {accept();res.json({email:link.email});}
  catch {res.status(409).json({error:'This link is no longer valid.'});}
});

router.post('/role',authMiddleware,requirePermission('team','write'),(req:AuthRequest,res)=>{
  const {user_id,role_id} = req.body;
  const db = getDatabase();
  if (typeof user_id!=='string' || typeof role_id!=='string' || !db.prepare('SELECT 1 FROM roles WHERE id=?').get(role_id)) {
    return void res.status(400).json({error:'Choose a valid user and role.'});
  }
  if (user_id===req.user!.id || (!isOwner(req.user!.id) && (role_id==='role-owner' || isOwner(user_id)))) {
    return void res.status(403).json({error:'This role cannot be changed.'});
  }
  const result = db.prepare('UPDATE user_roles SET role_id=? WHERE user_id=?').run(role_id,user_id);
  if (!result.changes) return void res.status(404).json({error:'Member not found.'});
  res.json({success:true});
});

router.post('/users', authMiddleware, requirePermission('team','write'), async (req: AuthRequest, res: Response) => {
  const input = z.object({email:emailAddress,full_name:z.string().trim().optional(),password:z.string().min(8),role_id:z.string()}).safeParse(req.body);
  if (!input.success) return void res.status(400).json({error:'Enter a valid email, role and a password of at least 8 characters.'});
  const { email, full_name, password, role_id } = input.data;
  if (role_id==='role-owner' && !isOwner(req.user!.id)) return void res.sendStatus(403);
  const db = getDatabase();
  const id = uuidv4();
  const hash = await bcrypt.hash(password, 10);
  try {
    db.transaction(()=>{
      db.prepare('INSERT INTO profiles (id,email,password_hash,full_name) VALUES(?,?,?,?)').run(id,email,hash,full_name || null);
      db.prepare('INSERT INTO user_roles(id,user_id,role_id) VALUES(?,?,?)').run(uuidv4(),id,role_id);
      db.prepare('DELETE FROM account_links WHERE email=?').run(email);
    })();
  } catch {
    return void res.status(409).json({error:'Check that this email is available and the role exists.'});
  }

  res.json({
    user: {
      id,
      email: email.toLowerCase(),
      full_name: full_name || null
    }
  });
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
