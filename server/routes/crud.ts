import { Router, Response } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { getDatabase, queryAll, queryOne, execute } from '../db/database.js';
import { authMiddleware, optionalAuthMiddleware, AuthRequest, getUserPermission } from '../middleware/auth.js';
import { logActivity, getEntityName } from '../utils/activityLogger.js';
import { assertValidColumns, InvalidColumnError } from '../db/columns.js';
import { workEntryLocked } from '../utils/workEntries.js';
import type { ParsedQs } from 'qs';

const router = Router();

const tableResourceMap: Record<string, string> = {
  clients: 'clients',
  client_contacts: 'clients',
  contacts: 'clients',
  contact_affiliations: 'clients',
  client_contact_history: 'clients',
  jobs: 'jobs',
  job_assignments: 'jobs',
  job_assets: 'jobs',
  timesheets: 'jobs',
  invoices: 'invoices',
  invoice_lines: 'invoices',
  payments: 'payments',
  expenses: 'expenses',
  purchases: 'purchases',
  purchase_allocations: 'purchases',
  items: 'inventory',
  inventory_movements: 'inventory',
  item_price_history: 'inventory',
  vendor_item_mappings: 'inventory',
  assets: 'assets',
  asset_documents: 'assets',
  asset_history: 'assets',
  asset_maintenance: 'assets',
  asset_versions: 'assets',
  issues: 'issues',
  issue_comments: 'issues',
  issue_assets: 'issues',
  issue_items: 'issues',
  issue_jobs: 'issues',
  issue_bookmarks: 'issues',
  issue_bookmark_links: 'issues',
  kb_articles: 'kb',
  kb_attachments: 'kb',
  kb_article_issues: 'kb',
  kb_article_history: 'kb',
  vendors: 'vendors',
  vendor_contacts: 'vendors',
  locations: 'locations',
  location_contacts: 'locations',
  bank_accounts: 'banking',
  bank_transactions: 'banking',
  profiles: 'team',
  profile_history: 'team',
  user_roles: 'team',
  roles: 'settings',
  resources: 'settings',
  role_permissions: 'settings',
  company_settings: 'settings',
  trading_names: 'settings',
  tax_rates: 'settings',
  accounts: 'banking',
  activity_log: 'settings',
  api_keys: 'settings',
  api_request_log: 'settings',
};

const allowedTables = new Set(Object.keys(tableResourceMap));
const identifier = /^[a-z_][a-z0-9_]*$/i;
const brandingFields = new Set(['app_name', 'logo_url', 'favicon_url', 'name', 'currency', 'currency_locale']);
const privateFields = new Set(['password_hash', 'invite_token', 'invite_expires_at', 'key_hash']);
const ledgerTables = new Set(['invoices', 'invoice_lines', 'payments', 'purchases', 'purchase_allocations', 'inventory_movements']);
const reconciliationFields = new Set([
  'is_reconciled', 'matched_payment_id', 'matched_purchase_id', 'balance_effect', 'reconciled_at', 'reconciled_by',
]);
const queryOptions = new Set(['select', 'order', 'limit', 'offset', 'count', 'or']);
const tablesWithUpdatedAt = new Set([
  'clients', 'jobs', 'assets', 'items', 'profiles', 'issues', 'locations', 'kb_articles',
  'contacts', 'contact_affiliations', 'company_settings',
]);

function presentRow(row: Record<string, unknown> | null) {
  if (!row) return row;
  for (const key of privateFields) delete row[key];
  for (const key of ['scopes','tags','old_values','new_values']) {
    const value = row[key];
    if (typeof value !== 'string') continue;
    try {
      const parsed = JSON.parse(value, (field, item) => privateFields.has(field) ? undefined : item);
      row[key] = key === 'scopes' && !Array.isArray(parsed) ? [String(parsed)] : parsed;
    } catch {
      row[key] = key === 'tags' || key === 'scopes' ? value.split(',').map(item => item.trim()).filter(Boolean) : null;
    }
  }
  return row;
}

type RelationConfig = {
  table: string;
  fk?: string;
  direction?: 'belongsTo' | 'hasMany';
  localKey?: string;
  remoteKey?: string;
};

type SelectRelation = {
  relationName: string;
  alias?: string;
  children: SelectRelation[];
};

/**
 * Thrown when a select references a relation name that has no entry in
 * `relationMappings`, or a belongsTo entry that is missing its `fk`.
 */
class InvalidRelationError extends Error {}
class PrivateSettingsError extends Error {}

const MAX_RELATION_DEPTH = 3;

type QueryParamValue = string | ParsedQs | (string | ParsedQs)[] | undefined;

const relationMappings: Record<string, Record<string, RelationConfig>> = {
  clients: {
    locations: { table: 'locations', fk: 'location_id' },
  },
  contacts: {
    contact_affiliations: { table: 'contact_affiliations', direction: 'hasMany', localKey: 'id', remoteKey: 'contact_id' },
  },
  contact_affiliations: {
    contacts: { table: 'contacts', fk: 'contact_id' },
    clients: { table: 'clients', fk: 'client_id' },
    vendors: { table: 'vendors', fk: 'vendor_id' },
  },
  jobs: {
    clients: { table: 'clients', fk: 'client_id' },
    locations: { table: 'locations', fk: 'location_id' },
    trading_names: { table: 'trading_names', fk: 'trading_name_id' },
    invoices: { table: 'invoices', direction: 'hasMany', localKey: 'id', remoteKey: 'job_id' },
  },
  invoices: {
    clients: { table: 'clients', fk: 'client_id' },
    jobs: { table: 'jobs', fk: 'job_id' },
  },
  invoice_lines: {
    invoices: { table: 'invoices', fk: 'invoice_id' },
  },
  payments: {
    invoices: { table: 'invoices', fk: 'invoice_id' },
  },
  purchases: {
    vendors: { table: 'vendors', fk: 'vendor_id' },
  },
  timesheets: {
    jobs: { table: 'jobs', fk: 'job_id' },
    profiles: { table: 'profiles', fk: 'user_id' },
    user_id: { table: 'profiles', fk: 'user_id' },  // alias for profiles:user_id syntax
  },
  expenses: {
    jobs: { table: 'jobs', fk: 'job_id' },
    vendors: { table: 'vendors', fk: 'vendor_id' },
  },
  assets: {
    assigned_client: { table: 'clients', fk: 'assigned_client_id' },
    assigned_client_id: { table: 'clients', fk: 'assigned_client_id' },  // alias for assigned_client:assigned_client_id syntax
  },
  job_assets: {
    jobs: { table: 'jobs', fk: 'job_id' },
    assets: { table: 'assets', fk: 'asset_id' },
  },
  job_assignments: {
    jobs: { table: 'jobs', fk: 'job_id' },
  },
  inventory_movements: {
    items: { table: 'items', fk: 'item_id' },
    jobs: { table: 'jobs', fk: 'job_id' },
  },
  issues: {
    clients: { table: 'clients', fk: 'client_id' },
    purchases: { table: 'purchases', fk: 'purchase_id' },
    jobs: { table: 'jobs', fk: 'job_id' },
    vendors: { table: 'vendors', fk: 'vendor_id' },
    assets: { table: 'assets', fk: 'asset_id' },
  },
  issue_jobs: {
    jobs: { table: 'jobs', fk: 'job_id' },
    issues: { table: 'issues', fk: 'issue_id' },
  },
  issue_assets: {
    assets: { table: 'assets', fk: 'asset_id' },
    issues: { table: 'issues', fk: 'issue_id' },
  },
  issue_items: {
    items: { table: 'items', fk: 'item_id' },
    issues: { table: 'issues', fk: 'issue_id' },
  },
  issue_bookmarks: {
    issues: { table: 'issues', fk: 'issue_id' },
  },
  issue_bookmark_links: {
    issue_bookmarks: { table: 'issue_bookmarks', fk: 'target_bookmark_id' },
  },
  kb_article_issues: {
    kb_articles: { table: 'kb_articles', fk: 'article_id' },
    issues: { table: 'issues', fk: 'issue_id' },
  },
  user_roles: {
    role_id: { table: 'roles', fk: 'role_id' },
    roles: { table: 'roles', fk: 'role_id' },
  },
  role_permissions: {
    resource_id: { table: 'resources', fk: 'resource_id' },
  },
};

function splitCommaList(value: string): string[] {
  const tokens: string[] = [];
  let buffer = '';
  let depth = 0;

  for (const char of value) {
    if (char === ',' && depth === 0) {
      if (buffer.trim()) {
        tokens.push(buffer.trim());
      }
      buffer = '';
      continue;
    }

    if (char === '(') depth++;
    if (char === ')') depth = Math.max(0, depth - 1);
    buffer += char;
  }

  if (buffer.trim()) {
    tokens.push(buffer.trim());
  }

  return tokens;
}

function parseSelect(select: string, depth = 0): { fields: string[]; relations: SelectRelation[] } {
  if (!select) {
    return { fields: ['*'], relations: [] };
  }

  const tokens = splitCommaList(select.replace(/\s+/g, ' '));
  const fields: string[] = [];
  const relations: SelectRelation[] = [];

  for (const token of tokens) {
    if (token === '*') {
      fields.push('*');
      continue;
    }

    const parenIndex = token.indexOf('(');
    if (parenIndex !== -1 && token.endsWith(')')) {
      if (depth >= MAX_RELATION_DEPTH) continue;
      const before = token.slice(0, parenIndex).trim();
      const inner = token.slice(parenIndex + 1, -1);
      const colon = before.indexOf(':');
      const [aliasPart, relationPart] = colon !== -1
        ? [before.slice(0, colon).trim(), before.slice(colon + 1).trim()]
        : [undefined, before];

      // Related rows keep their existing projection; parse inner selects for
      // nested relation names only.
      const { relations: children } = parseSelect(inner, depth + 1);

      relations.push({
        relationName: relationPart,
        alias: aliasPart,
        children,
      });
      continue;
    }

    fields.push(token);
  }

  if (fields.length === 0) {
    fields.push('*');
  }

  return { fields, relations };
}

function normalizeQueryValue(value: any): string | undefined {
  if (!value) return undefined;
  if (Array.isArray(value)) {
    const first = value[0];
    return typeof first === 'string' ? first : undefined;
  }
  return typeof value === 'string' ? value : undefined;
}

function normalizePayload(table: string, payload: Record<string, any>) {
  const normalized: Record<string, any> = { ...payload };

  Object.entries(normalized).forEach(([key, value]) => {
    if (typeof value === 'boolean') {
      normalized[key] = value ? 1 : 0;
      return;
    }
    if (value && typeof value === 'object') {
      normalized[key] = JSON.stringify(value);
    }
  });

  if (table === 'trading_names') {
    if (normalized.bsb !== undefined && normalized.bank_bsb === undefined) {
      normalized.bank_bsb = normalized.bsb;
      delete normalized.bsb;
    }
    if (normalized.account_number !== undefined && normalized.bank_account_number === undefined) {
      normalized.bank_account_number = normalized.account_number;
      delete normalized.account_number;
    }
  }

  return normalized;
}

function assertExposedColumns(table: string, columns: string[], brandingOnly = false) {
  if (brandingOnly && columns.some(column => !brandingFields.has(column))) {
    throw new PrivateSettingsError();
  }
  if (columns.some(column => privateFields.has(column))) throw new InvalidColumnError();
  assertValidColumns(table, columns);
}

function buildWhereClause(
  query: Record<string, any>,
  tableName: string,
  brandingOnly = false,
  id?: string,
): { clause: string; params: any[] } {
  const conditions = id === undefined ? [] : [`${tableName}.id = ?`];
  const params: any[] = id === undefined ? [] : [id];

  const parseValues = (raw: string): any[] => {
    const trimmed = raw.trim();
    const unwrapped = trimmed.startsWith('(') && trimmed.endsWith(')')
      ? trimmed.slice(1, -1)
      : trimmed;
    return unwrapped
      .split(',')
      .map(value => value.trim().replace(/^"|"$/g, '').replace(/^'|'$/g, ''))
      .filter(Boolean);
  };

  const normalizeBooleanValue = (value: string): string | number => {
    if (value === 'true') return 1;
    if (value === 'false') return 0;
    return value;
  };

  const buildCondition = (field: string, operator: string, value: string, negated: boolean) => {
    assertExposedColumns(tableName, [field], brandingOnly);
    const column = `${tableName}.${field}`;

    switch (operator) {
      case 'eq':
        return { sql: `${column} ${negated ? '!=' : '='} ?`, params: [normalizeBooleanValue(value)] };
      case 'neq':
        return { sql: `${column} ${negated ? '=' : '!='} ?`, params: [normalizeBooleanValue(value)] };
      case 'gt':
        return { sql: `${column} ${negated ? '<=' : '>'} ?`, params: [normalizeBooleanValue(value)] };
      case 'gte':
        return { sql: `${column} ${negated ? '<' : '>='} ?`, params: [normalizeBooleanValue(value)] };
      case 'lt':
        return { sql: `${column} ${negated ? '>=' : '<'} ?`, params: [normalizeBooleanValue(value)] };
      case 'lte':
        return { sql: `${column} ${negated ? '>' : '<='} ?`, params: [normalizeBooleanValue(value)] };
      case 'like':
        return { sql: `${column} ${negated ? 'NOT LIKE' : 'LIKE'} ?`, params: [value] };
      case 'ilike':
        return { sql: `${column} ${negated ? 'NOT LIKE' : 'LIKE'} ? COLLATE NOCASE`, params: [value] };
      case 'is': {
        if (value === 'null') {
          return { sql: `${column} IS ${negated ? 'NOT ' : ''}NULL`, params: [] };
        }
        if (value === 'not.null') {
          return { sql: `${column} IS ${negated ? '' : 'NOT '}NULL`, params: [] };
        }
        return { sql: `${column} IS ${negated ? 'NOT ' : ''}?`, params: [value] };
      }
      case 'in': {
        const values = parseValues(value).map(entry =>
          typeof entry === 'string' ? normalizeBooleanValue(entry) : entry
        );
        const placeholders = values.map(() => '?').join(',');
        return {
          sql: `${column} ${negated ? 'NOT ' : ''}IN (${placeholders})`,
          params: values,
        };
      }
      default:
        return { sql: `${column} ${negated ? '!=' : '='} ?`, params: [normalizeBooleanValue(value)] };
    }
  };

  const parseFilter = (raw: string) => {
    const parts = raw.split('.');
    const field = parts[0];
    let operator = parts[1];
    let negated = false;

    if (operator === 'not') {
      negated = true;
      operator = parts[2];
      parts.splice(0, 3);
    } else {
      parts.splice(0, 2);
    }

    const value = parts.join('.');
    return buildCondition(field, operator, value, negated);
  };

  for (const [key, value] of Object.entries(query)) {
    if (queryOptions.has(key)) continue;

    if (key.includes('.not.')) {
      const [field, operator] = key.split('.not.');
      const clause = buildCondition(field, operator, String(value), true);
      conditions.push(clause.sql);
      params.push(...clause.params);
      continue;
    }

    if (key.includes('.')) {
      const clause = parseFilter(`${key}.${String(value)}`.replace('..', '.'));
      conditions.push(clause.sql);
      params.push(...clause.params);
      continue;
    }

    assertExposedColumns(tableName, [key], brandingOnly);
    conditions.push(`${tableName}.${key} = ?`);
    params.push(value);
  }

  const orValue = normalizeQueryValue(query.or as QueryParamValue);
  if (orValue) {
    const orParts = splitCommaList(orValue);
    const orConditions: string[] = [];
    const orParams: any[] = [];

    orParts.forEach(part => {
      if (!part) return;
      const clause = parseFilter(part);
      orConditions.push(clause.sql);
      orParams.push(...clause.params);
    });

    if (orConditions.length > 0) {
      conditions.push(`(${orConditions.join(' OR ')})`);
      params.push(...orParams);
    }
  }

  return {
    clause: conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '',
    params,
  };
}

function validateRelations(table: string, relations: SelectRelation[]) {
  const tableRelations = relationMappings[table] ?? {};
  for (const { relationName, alias, children } of relations) {
    if (!Object.hasOwn(tableRelations, relationName)) {
      throw new InvalidRelationError(`Unknown relation '${relationName}' for table '${table}'`);
    }
    const config = tableRelations[relationName];
    if (config.direction !== 'hasMany' && !config.fk) {
      throw new InvalidRelationError(`Relation '${relationName}' for table '${table}' is missing an fk configuration`);
    }
    if (alias !== undefined && (!identifier.test(alias) || Object.hasOwn(Object.prototype, alias) || privateFields.has(alias.toLowerCase()))) {
      throw new InvalidColumnError();
    }
    validateRelations(config.table, children);
  }
}

function getSelect(table: string, select: string | undefined, brandingOnly: boolean) {
  const { fields, relations } = parseSelect(select || '*');
  if (brandingOnly && relations.length) throw new PrivateSettingsError();
  assertExposedColumns(table, brandingOnly ? fields : fields.filter(field => field !== '*'), brandingOnly);
  validateRelations(table, relations);

  if (fields.includes('*')) return { fieldList: `${table}.*`, relations };
  const projection = new Set(fields);
  for (const { relationName } of relations) {
    const config = relationMappings[table][relationName];
    projection.add(config.direction === 'hasMany' ? config.localKey || 'id' : config.fk!);
  }
  return { fieldList: [...projection].map(field => `${table}.${field}`).join(', '), relations };
}

function getOrderClause(table: string, order: string | undefined, brandingOnly: boolean) {
  const parts = (order || '').split(',').map(part => part.trim()).filter(Boolean);
  if (!parts.length) return '';
  const columns = parts.map(part => {
    const [field, direction] = part.split('.');
    assertExposedColumns(table, [field], brandingOnly);
    return `${table}.${field} ${direction === 'desc' ? 'DESC' : 'ASC'}`;
  });
  return `ORDER BY ${columns.join(', ')}`;
}

async function attachRelations(table: string, rows: any[], relations: SelectRelation[], userId: string): Promise<void> {
  if (!rows.length) return;

  for (const rel of relations) {
    const config = relationMappings[table][rel.relationName];
    // Team readers can see role names even without access to Settings.
    if (table !== 'user_roles') {
      const permission = await getUserPermission(userId, tableResourceMap[config.table]);
      if (permission !== 'read' && permission !== 'write') continue;
    }
    const alias = rel.alias || rel.relationName;

    if (config.direction === 'hasMany') {
      const parentKey = config.localKey || 'id';
      const remoteKey = config.remoteKey || `${table.slice(0, -1)}_id`;
      const parentIds = Array.from(new Set(rows.map(row => row[parentKey]).filter(Boolean)));
      if (!parentIds.length) {
        rows.forEach(row => (row[alias] = []));
        continue;
      }

      const placeholders = parentIds.map(() => '?').join(',');
      const result = queryAll<any>(
        `SELECT * FROM ${config.table} WHERE ${remoteKey} IN (${placeholders})`,
        parentIds,
      );

      if (result.error) continue;

      const relatedRows = (result.data || []).map(presentRow);
      const grouped = new Map<string | number, Record<string, unknown>[]>();
      relatedRows.forEach(item => {
        const key = item[remoteKey];
        if (typeof key !== 'string' && typeof key !== 'number') return;
        if (!grouped.has(key)) grouped.set(key, []);
        grouped.get(key)!.push(item);
      });

      rows.forEach(row => {
        const key = row[parentKey];
        row[alias] = grouped.get(key) || [];
      });

      // Recurse over the flattened (ungrouped) related rows - each row
      // object is shared by reference with the arrays attached above, so
      // mutating it here is visible on every parent row it was grouped into.
      if (rel.children.length) {
        await attachRelations(config.table, relatedRows, rel.children, userId);
      }
    } else {
      const fk = config.fk!;
      const ids = Array.from(new Set(rows.map(row => row[fk]).filter(Boolean)));
      if (!ids.length) {
        rows.forEach(row => (row[alias] = null));
        continue;
      }

      const placeholders = ids.map(() => '?').join(',');
      const projection = config.table === 'profiles' ? 'id, full_name, email' : '*';
      const result = queryAll<any>(`SELECT ${projection} FROM ${config.table} WHERE id IN (${placeholders})`, ids);
      if (result.error) continue;

      const map = new Map<string | number, any>();
      (result.data || []).forEach(item => map.set(item.id, presentRow(item)));
      rows.forEach(row => {
        row[alias] = map.get(row[fk]) || null;
      });

      // Recurse over the unique attached objects (one fetch/attach per
      // distinct related row, not per parent row) - same reference-sharing
      // reasoning as the hasMany branch above.
      if (rel.children.length) {
        const uniqueAttached = Array.from(map.values());
        await attachRelations(config.table, uniqueAttached, rel.children, userId);
      }
    }
  }
}

async function withAuth(
  req: AuthRequest,
  res: Response,
  table: string,
  handler: (brandingOnly: boolean) => Promise<void>,
  options?: { write?: boolean },
) {
  const write = options?.write === true;
  // Workspace pages read company defaults; only branding is available before sign-in.
  const companyRead = table === 'company_settings' && !write;
  const authenticate = companyRead ? optionalAuthMiddleware : authMiddleware;
  authenticate(req, res, () => {});
  if (res.headersSent) return;

  if (!companyRead) {
    const permission = await getUserPermission(req.user!.id, tableResourceMap[table]);
    if (permission !== 'read' && permission !== 'write') {
      return void res.status(403).json({ error: 'Access denied' });
    }
    if (write && permission !== 'write') {
      return void res.status(403).json({ error: 'Write access denied' });
    }
  }

  const ownerOnly = ['api_keys', 'api_request_log'].includes(table)
    || (write && ['roles', 'role_permissions', 'resources'].includes(table));
  if (ownerOnly && !queryOne("SELECT 1 FROM user_roles WHERE user_id = ? AND role_id = 'role-owner'", [req.user!.id]).data) {
    return void res.status(403).json({ error: 'Only owners can manage access.' });
  }

  if (write) {
    const body = req.body ?? {};
    const records = Array.isArray(body) && req.method === 'POST' ? body : [body];
    if (records.some(record => !record || typeof record !== 'object' || Array.isArray(record))) {
      return void res.status(400).json({ error: 'Expected an object for each record.' });
    }
    if (ledgerTables.has(table) || (table === 'bank_transactions'
      && (req.method === 'PATCH' || records.some(row => Object.keys(row).some(key => reconciliationFields.has(key)))))) {
      return void res.status(403).json({ error: 'Use the billing, stock or reconciliation controls to update the ledger.' });
    }

    const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    if (table === 'user_roles' || (table === 'profiles'
      && (req.method !== 'PATCH' || !id || Object.hasOwn(body, 'email') || Object.hasOwn(body, 'id')))) {
      return void res.status(403).json({ error: 'Use the team account controls.' });
    }
    if (table === 'profiles') {
      if (req.user!.id === id) {
        if (Object.hasOwn(body, 'is_active') && ![true, 1, '1'].includes(body.is_active)) {
          return void res.status(403).json({ error: 'This account is protected.' });
        }
      } else if (queryOne("SELECT 1 FROM user_roles WHERE user_id = ? AND role_id = 'role-owner'", [id]).data) {
        return void res.status(403).json({ error: 'This account is protected.' });
      }
    }
    if (workEntryLocked(table, req.method, id, body)) {
      return void res.status(409).json({ error: 'Edit an individual entry that is not linked to an invoice or purchase.' });
    }
  }

  try {
    await handler(companyRead && !req.user);
  } catch (err) {
    if (err instanceof InvalidColumnError) {
      res.status(400).json({ error: 'Invalid column name' });
    } else if (err instanceof InvalidRelationError) {
      res.status(400).json({ error: err.message });
    } else if (err instanceof PrivateSettingsError) {
      res.status(401).json({ error: 'Authentication required.' });
    } else {
      throw err;
    }
  }
}

router.get('/:table', (req: AuthRequest, res: Response) => {
  const tableParam = Array.isArray(req.params.table) ? req.params.table[0] : req.params.table;
  if (!tableParam || !allowedTables.has(tableParam)) {
    res.status(400).json({ error: `Invalid table: ${tableParam || 'unknown'}` });
    return;
  }

  return withAuth(req, res, tableParam, async brandingOnly => {
    const { select, order, limit, offset, count } = req.query as Record<string, QueryParamValue>;
    const { fieldList, relations } = getSelect(tableParam, normalizeQueryValue(select), brandingOnly);
    const { clause, params } = buildWhereClause(req.query, tableParam, brandingOnly);
    const orderClause = getOrderClause(tableParam, normalizeQueryValue(order), brandingOnly);

    let limitClause = '';
    const pageParams: number[] = [];
    const limitValue = normalizeQueryValue(limit);
    if (limitValue) {
      const pageSize = parseInt(limitValue, 10);
      const start = parseInt(normalizeQueryValue(offset) ?? '0', 10);
      if (!Number.isSafeInteger(pageSize) || !Number.isSafeInteger(start)) {
        res.status(400).json({ error: 'Invalid limit or offset' });
        return;
      }
      limitClause = 'LIMIT ? OFFSET ?';
      pageParams.push(pageSize, start);
    }
    const sql = `SELECT ${fieldList} FROM ${tableParam} ${clause} ${orderClause} ${limitClause}`.trim();
    const result = queryAll<any>(sql, [...params, ...pageParams]);

    if (result.error) {
      res.status(500).json({ error: result.error.message });
      return;
    }

    const data = result.data || [];
    if (req.user) await attachRelations(tableParam, data, relations, req.user.id);

    if (normalizeQueryValue(count) === 'exact') {
      const countResult = queryOne<{ count: number }>(`SELECT COUNT(*) as count FROM ${tableParam} ${clause}`, params);
      res.setHeader('Content-Range', `0-${data.length}/${countResult.data?.count || 0}`);
    }

    res.json(data.map(presentRow));
  });
});

router.get('/:table/:id', (req: AuthRequest, res: Response) => {
  const tableParam = Array.isArray(req.params.table) ? req.params.table[0] : req.params.table;
  const idParam = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  if (!tableParam || !allowedTables.has(tableParam)) {
    res.status(400).json({ error: `Invalid table: ${tableParam || 'unknown'}` });
    return;
  }

  return withAuth(req, res, tableParam, async brandingOnly => {
    const { fieldList, relations } = getSelect(tableParam, normalizeQueryValue(req.query.select), brandingOnly);
    const { clause, params } = buildWhereClause(req.query, tableParam, brandingOnly, idParam);
    const orderClause = getOrderClause(tableParam, normalizeQueryValue(req.query.order), brandingOnly);
    const result = queryOne<any>(`SELECT ${fieldList} FROM ${tableParam} ${clause} ${orderClause}`, params);

    if (result.error) {
      res.status(500).json({ error: result.error.message });
      return;
    }

    if (!result.data) {
      res.status(404).json({ error: 'Not found' });
      return;
    }

    if (req.user) await attachRelations(tableParam, [result.data], relations, req.user.id);
    res.json(presentRow(result.data));
  });
});

router.post('/:table', (req: AuthRequest, res: Response) => {
  const tableParam = Array.isArray(req.params.table) ? req.params.table[0] : req.params.table;
  if (!tableParam || !allowedTables.has(tableParam)) {
    res.status(400).json({ error: `Invalid table: ${tableParam || 'unknown'}` });
    return;
  }

  return withAuth(req, res, tableParam, async () => {
    // Handle batch inserts (array of records)
    if (Array.isArray(req.body)) {
      const records = req.body.map(item => {
        const data = normalizePayload(tableParam, item);
        data.id ||= uuidv4();
        return data;
      });
      for (const record of records) {
        assertExposedColumns(tableParam, Object.keys(record));
      }

      const db = getDatabase();
      const read = db.prepare(`SELECT * FROM ${tableParam} WHERE id = ?`);
      const insertBatch = db.transaction(() => records.map(record => {
        const columns = Object.keys(record);
        const placeholders = columns.map(() => '?').join(', ');
        db.prepare(`INSERT INTO ${tableParam} (${columns.join(', ')}) VALUES (${placeholders})`).run(...Object.values(record));

        const created = read.get(record.id) as Record<string, unknown>;
        logActivity({
          table: tableParam,
          action: 'created',
          entityId: record.id,
          entityName: getEntityName(tableParam, created),
          userId: req.user?.id || null,
          oldValues: null,
          newValues: created,
          source: 'browser',
        });
        return presentRow(created);
      }));
      try {
        res.status(201).json(insertBatch());
      } catch (error) {
        res.status(500).json({ error: (error as Error).message });
      }
      return;
    }

    // Handle single insert
    const data = normalizePayload(tableParam, req.body || {});
    if (!data.id) {
      data.id = uuidv4();
    }

    // For company_settings, use UPSERT since there's typically only one row
    if (tableParam === 'company_settings') {
      data.updated_at = new Date().toISOString();

      const columns = Object.keys(data);
      assertExposedColumns(tableParam, columns);
      const placeholders = columns.map(() => '?').join(', ');
      const values = Object.values(data);
      const updateClauses = columns.filter(col => col !== 'id').map(col => `${col} = excluded.${col}`).join(', ');

      const sql = `INSERT INTO ${tableParam} (${columns.join(', ')}) VALUES (${placeholders}) 
                   ON CONFLICT(id) DO UPDATE SET ${updateClauses}`;
      const result = execute(sql, values);

      if (result.error) {
        res.status(500).json({ error: result.error.message });
        return;
      }

      const created = queryOne<any>(`SELECT * FROM ${tableParam} WHERE id = ?`, [data.id]);
      // Log activity for company_settings upsert
      if (created.data) {
        logActivity({
          table: tableParam,
          action: 'updated',
          entityId: data.id,
          entityName: getEntityName(tableParam, created.data),
          userId: req.user?.id || null,
          oldValues: null,
          newValues: created.data,
          source: 'browser',
        });
      }
      res.status(201).json(presentRow(created.data));
      return;
    }

    const columns = Object.keys(data);
    assertExposedColumns(tableParam, columns);
    const placeholders = columns.map(() => '?').join(', ');
    const values = Object.values(data);

    const sql = `INSERT INTO ${tableParam} (${columns.join(', ')}) VALUES (${placeholders})`;
    const result = execute(sql, values);

    if (result.error) {
      res.status(500).json({ error: result.error.message });
      return;
    }

    const created = queryOne<any>(`SELECT * FROM ${tableParam} WHERE id = ?`, [data.id]);
    // Log activity for single insert
    if (created.data) {
      logActivity({
        table: tableParam,
        action: 'created',
        entityId: data.id,
        entityName: getEntityName(tableParam, created.data),
        userId: req.user?.id || null,
        oldValues: null,
        newValues: created.data,
        source: 'browser',
      });
    }
    res.status(201).json(presentRow(created.data));
  }, { write: true });
});

router.patch('/:table/:id', (req: AuthRequest, res: Response) => {
  const tableParam = Array.isArray(req.params.table) ? req.params.table[0] : req.params.table;
  const idParam = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  if (!tableParam || !allowedTables.has(tableParam)) {
    res.status(400).json({ error: `Invalid table: ${tableParam || 'unknown'}` });
    return;
  }

  return withAuth(req, res, tableParam, async () => {
    // Fetch old record before update for activity logging
    const oldRecord = queryOne<any>(`SELECT * FROM ${tableParam} WHERE id = ?`, [idParam]);
    
    const data = normalizePayload(tableParam, req.body || {});

    if (tablesWithUpdatedAt.has(tableParam)) {
      data.updated_at = new Date().toISOString();
    }

    assertExposedColumns(tableParam, Object.keys(data));
    if (!Object.keys(data).length) {
      return void res.status(400).json({ error: 'No fields specified for update' });
    }

    const sets = Object.keys(data).map(key => `${key} = ?`).join(', ');
    const values = [...Object.values(data), idParam];

    const sql = `UPDATE ${tableParam} SET ${sets} WHERE id = ?`;
    const result = execute(sql, values);

    if (result.error) {
      res.status(500).json({ error: result.error.message });
      return;
    }

    const updated = presentRow(queryOne<any>(`SELECT * FROM ${tableParam} WHERE id = ?`, [idParam]).data);
    // Log activity for update
    if (updated) {
      logActivity({
        table: tableParam,
        action: 'updated',
        entityId: idParam,
        entityName: getEntityName(tableParam, updated),
        userId: req.user?.id || null,
        oldValues: presentRow(oldRecord.data),
        newValues: updated,
        source: 'browser',
      });
    }
    res.json(updated);
  }, { write: true });
});

router.patch('/:table', (req: AuthRequest, res: Response) => {
  const tableParam = Array.isArray(req.params.table) ? req.params.table[0] : req.params.table;
  if (!tableParam || !allowedTables.has(tableParam)) {
    res.status(400).json({ error: `Invalid table: ${tableParam || 'unknown'}` });
    return;
  }

  return withAuth(req, res, tableParam, async () => {
    const data = normalizePayload(tableParam, req.body || {});

    if (tablesWithUpdatedAt.has(tableParam)) {
      data.updated_at = new Date().toISOString();
    }

    assertExposedColumns(tableParam, Object.keys(data));
    if (!Object.keys(data).length) {
      return void res.status(400).json({ error: 'No fields specified for update' });
    }

    const { clause, params } = buildWhereClause(req.query, tableParam);
    if (!clause) {
      res.status(400).json({ error: 'No filters specified for update' });
      return;
    }

    // Fetch old records before bulk update for activity logging
    const oldRecords = queryAll<any>(`SELECT * FROM ${tableParam} ${clause}`, params);
    const oldRecordsMap = new Map<string, any>();
    (oldRecords.data || []).forEach(record => oldRecordsMap.set(record.id, record));

    const sets = Object.keys(data).map(key => `${key} = ?`).join(', ');
    const values = [...Object.values(data), ...params];
    const sql = `UPDATE ${tableParam} SET ${sets} ${clause} RETURNING *`;
    const updated = queryAll<any>(sql, values);

    if (updated.error) {
      res.status(500).json({ error: updated.error.message });
      return;
    }

    // Log activity for each updated record
    (updated.data || []).forEach(record => {
      logActivity({
        table: tableParam,
        action: 'updated',
        entityId: record.id,
        entityName: getEntityName(tableParam, record),
        userId: req.user?.id || null,
        oldValues: oldRecordsMap.get(record.id) || null,
        newValues: record,
        source: 'browser',
      });
    });
    res.json((updated.data || []).map(presentRow));
  }, { write: true });
});

// Bulk delete with equality filters.
router.delete('/:table', (req: AuthRequest, res: Response) => {
  const tableParam = Array.isArray(req.params.table) ? req.params.table[0] : req.params.table;
  if (!tableParam || !allowedTables.has(tableParam)) {
    res.status(400).json({ error: `Invalid table: ${tableParam || 'unknown'}` });
    return;
  }

  return withAuth(req, res, tableParam, async () => {
    if (Object.entries(req.query).some(([key, value]) => !key.endsWith('.eq') || typeof value !== 'string')) {
      return void res.status(400).json({ error: 'Bulk delete requires equality filters' });
    }
    const { clause, params } = buildWhereClause(req.query, tableParam);
    if (!clause) {
      res.status(400).json({ error: 'No filter conditions specified for bulk delete' });
      return;
    }
    
    // Fetch records before delete for activity logging
    const oldRecords = queryAll<any>(`SELECT * FROM ${tableParam} ${clause}`, params);
    
    const result = execute(`DELETE FROM ${tableParam} ${clause}`, params);

    if (result.error) {
      res.status(500).json({ error: result.error.message });
      return;
    }

    // Log activity for each deleted record
    for (const record of oldRecords.data || []) {
      logActivity({
        table: tableParam,
        action: 'deleted',
        entityId: record.id,
        entityName: getEntityName(tableParam, record),
        userId: req.user?.id || null,
        oldValues: record,
        newValues: null,
        source: 'browser',
      });
    }

    res.status(204).send();
  }, { write: true });
});

// Single record delete by ID
router.delete('/:table/:id', (req: AuthRequest, res: Response) => {
  const tableParam = Array.isArray(req.params.table) ? req.params.table[0] : req.params.table;
  const idParam = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  if (!tableParam || !allowedTables.has(tableParam)) {
    res.status(400).json({ error: `Invalid table: ${tableParam || 'unknown'}` });
    return;
  }

  return withAuth(req, res, tableParam, async () => {
    // Fetch record before delete for activity logging
    const oldRecord = queryOne<any>(`SELECT * FROM ${tableParam} WHERE id = ?`, [idParam]);
    
    const result = execute(`DELETE FROM ${tableParam} WHERE id = ?`, [idParam]);

    if (result.error) {
      res.status(500).json({ error: result.error.message });
      return;
    }

    // Log activity for delete
    if (oldRecord.data) {
      logActivity({
        table: tableParam,
        action: 'deleted',
        entityId: idParam,
        entityName: getEntityName(tableParam, oldRecord.data),
        userId: req.user?.id || null,
        oldValues: oldRecord.data,
        newValues: null,
        source: 'browser',
      });
    }

    res.status(204).send();
  }, { write: true });
});

router.post('/rpc/:function', authMiddleware, async (req: AuthRequest, res: Response) => {
  const { function: fn } = req.params;

  switch (fn) {
    case 'search_records': {
      const term = String(req.body?.term || '').trim().slice(0, 100);
      if (!term) return void res.json([]);
      const matches: { name: string; href: string }[] = [];
      const sources = [
        ['jobs', 'jobs', "coalesce(job_number || ' · ', '') || name"],
        ['clients', 'clients', 'name'],
        ['contacts', 'contacts', 'name', "name || ' ' || coalesce(email, '')"],
        ['invoices', 'invoices', 'invoice_number'],
        ['items', 'inventory', "coalesce(sku || ' · ', '') || name"],
        ['assets', 'assets', "coalesce(asset_tag || ' · ', '') || name"],
        ['vendors', 'vendors', 'name'],
        ['issues', 'issues', 'title'],
        ['locations', 'locations', 'name'],
        ['kb_articles', 'knowledge-base', 'title'],
        ['bank_accounts', 'banking', 'name'],
        ['profiles', 'team', "coalesce(nullif(full_name, ''), email)", "coalesce(full_name, '') || ' ' || email"],
      ];
      for (const [table, route, label, search = label] of sources) {
        const permission = await getUserPermission(req.user!.id, tableResourceMap[table]);
        if (permission !== 'read' && permission !== 'write') continue;
        const rows = queryAll<{ id: string; name: string }>(
          `SELECT id, ${label} AS name, instr(lower(${search}), lower(?)) AS position
           FROM ${table} WHERE position > 0 ORDER BY position, name, id LIMIT 5`,
          [term],
        );
        if (rows.error) return void res.status(500).json({ error: 'Search failed' });
        for (const row of rows.data || []) matches.push({ name: row.name, href: `/${route}/${encodeURIComponent(row.id)}` });
      }
      res.json(matches);
      break;
    }
    case 'my_access': {
      const role = queryOne(
        `SELECT r.id, r.name, r.description, r.is_system FROM roles r
         JOIN user_roles u ON u.role_id = r.id WHERE u.user_id = ?`, [req.user!.id],
      );
      const permissions = queryAll<{ name: string; permission: string }>(
        `SELECT r.name, p.permission FROM user_roles u JOIN role_permissions p ON u.role_id = p.role_id
         JOIN resources r ON r.id = p.resource_id WHERE u.user_id = ?`, [req.user!.id],
      );
      res.json({ role: role.data, permissions: Object.fromEntries((permissions.data || []).map(p => [p.name, p.permission])) });
      break;
    }
    case 'is_setup_complete':
      {
        const result = queryOne<{ setup_completed: number }>('SELECT setup_completed FROM company_settings LIMIT 1');
        res.json(result.data?.setup_completed === 1);
      }
      break;
    case 'can_read':
    case 'can_write': {
      const resource = req.body?._resource_name;
      const permission = typeof resource === 'string' ? await getUserPermission(req.user!.id, resource) : 'none';
      res.json(permission === 'write' || (fn === 'can_read' && permission === 'read'));
      break;
    }
    default:
      res.status(404).json({ error: `Unknown function: ${fn}` });
  }
});

export default router;
