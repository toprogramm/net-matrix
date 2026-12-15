import {
  ConnectivityRule,
  DevicePool,
  EndpointRef,
  EndpointScope,
  HostItem,
  NetEnvironment,
  NodePosition,
  PoolKind,
  Protocol,
} from '../types';

const VALID_POOL_KINDS = new Set<PoolKind>(['internal', 'client', 'external']);
const VALID_SCOPES = new Set<EndpointScope>(['subnet', 'hosts', 'custom']);
const VALID_PROTOCOLS = new Set<Protocol>(['TCP', 'UDP', 'TCP+UDP', 'ICMP', 'ANY']);

export function generateEnvId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `env-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function normalizeHost(raw: unknown, poolIdx: number, hostIdx: number): { host?: HostItem; error?: string } {
  if (!isRecord(raw)) {
    return { error: `pools[${poolIdx}].hosts[${hostIdx}]: ожидается объект хоста.` };
  }
  const ip = typeof raw.ip === 'string' ? raw.ip.trim() : '';
  if (!ip) {
    return { error: `pools[${poolIdx}].hosts[${hostIdx}]: отсутствует обязательное поле "ip".` };
  }
  const id =
    typeof raw.id === 'string' && raw.id.trim()
      ? raw.id.trim()
      : `h-${poolIdx + 1}-${hostIdx + 1}`;
  const host: HostItem = {
    id,
    ip,
  };
  if (typeof raw.hostname === 'string' && raw.hostname.trim()) {
    host.hostname = raw.hostname.trim();
  }
  if (typeof raw.note === 'string' && raw.note.trim()) {
    host.note = raw.note.trim();
  }
  return { host };
}

function normalizePool(raw: unknown, idx: number): { pool?: DevicePool; error?: string } {
  if (!isRecord(raw)) {
    return { error: `pools[${idx}]: ожидается объект пула.` };
  }
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  if (!id) {
    return { error: `pools[${idx}]: отсутствует обязательное строковое поле "id".` };
  }
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : id;

  const rawHosts = raw.hosts === undefined ? [] : raw.hosts;
  if (!Array.isArray(rawHosts)) {
    return { error: `pools[${idx}].hosts: ожидается массив.` };
  }

  const hosts: HostItem[] = [];
  for (let i = 0; i < rawHosts.length; i++) {
    const res = normalizeHost(rawHosts[i], idx, i);
    if (res.error || !res.host) {
      return { error: res.error || `pools[${idx}].hosts[${i}]: некорректный хост.` };
    }
    hosts.push(res.host);
  }

  const kind: PoolKind =
    typeof raw.kind === 'string' && VALID_POOL_KINDS.has(raw.kind as PoolKind)
      ? (raw.kind as PoolKind)
      : 'internal';

  const pool: DevicePool = {
    id,
    name,
    vlan: typeof raw.vlan === 'string' ? raw.vlan : '',
    subnet: typeof raw.subnet === 'string' ? raw.subnet : '',
    kind,
    hidden: Boolean(raw.hidden),
    hosts,
  };

  if (typeof raw.domain === 'string' && raw.domain.trim()) {
    pool.domain = raw.domain.trim();
  }
  if (typeof raw.group === 'string' && raw.group.trim()) {
    pool.group = raw.group.trim();
  }
  if (typeof raw.description === 'string' && raw.description.trim()) {
    pool.description = raw.description.trim();
  }

  return { pool };
}

function normalizeEndpoint(
  raw: unknown,
  path: string
): { endpoint?: EndpointRef; error?: string } {
  if (!isRecord(raw)) {
    return { error: `${path}: ожидается объект EndpointRef.` };
  }
  const endpoint: EndpointRef = {};
  if (typeof raw.poolId === 'string' && raw.poolId.trim()) {
    endpoint.poolId = raw.poolId.trim();
  }
  if (typeof raw.scope === 'string' && VALID_SCOPES.has(raw.scope as EndpointScope)) {
    endpoint.scope = raw.scope as EndpointScope;
  }
  if (typeof raw.customAddress === 'string' && raw.customAddress.trim()) {
    endpoint.customAddress = raw.customAddress.trim();
  }
  if (typeof raw.customLabel === 'string' && raw.customLabel.trim()) {
    endpoint.customLabel = raw.customLabel.trim();
  }
  return { endpoint };
}

function normalizeRule(raw: unknown, idx: number): { rule?: ConnectivityRule; error?: string } {
  if (!isRecord(raw)) {
    return { error: `rules[${idx}]: ожидается объект правила.` };
  }
  const id =
    typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `r-${idx + 1}`;

  const srcRes = normalizeEndpoint(raw.source, `rules[${idx}].source`);
  if (srcRes.error || !srcRes.endpoint) {
    return { error: srcRes.error || `rules[${idx}].source: некорректный объект.` };
  }
  const dstRes = normalizeEndpoint(raw.destination, `rules[${idx}].destination`);
  if (dstRes.error || !dstRes.endpoint) {
    return { error: dstRes.error || `rules[${idx}].destination: некорректный объект.` };
  }

  const protocol: Protocol =
    typeof raw.protocol === 'string' && VALID_PROTOCOLS.has(raw.protocol as Protocol)
      ? (raw.protocol as Protocol)
      : 'TCP';

  const rule: ConnectivityRule = {
    id,
    group: typeof raw.group === 'string' ? raw.group : '',
    source: srcRes.endpoint,
    destination: dstRes.endpoint,
    protocol,
    ports: typeof raw.ports === 'string' ? raw.ports : '',
    purpose: typeof raw.purpose === 'string' ? raw.purpose : '',
    done: Boolean(raw.done),
    verified: Boolean(raw.verified),
    ignored: Boolean(raw.ignored),
  };

  if (typeof raw.comment === 'string' && raw.comment.trim()) {
    rule.comment = raw.comment;
  }

  return { rule };
}

function normalizeLayout(raw: unknown): Record<string, NodePosition> | undefined {
  if (!isRecord(raw)) return undefined;
  const cleanLayout: Record<string, NodePosition> = {};
  for (const [key, val] of Object.entries(raw)) {
    if (
      isRecord(val) &&
      typeof val.x === 'number' &&
      typeof val.y === 'number' &&
      Number.isFinite(val.x) &&
      Number.isFinite(val.y)
    ) {
      cleanLayout[key] = { x: val.x, y: val.y };
    }
  }
  return Object.keys(cleanLayout).length > 0 ? cleanLayout : undefined;
}

export type ValidationResult =
  | { ok: true; env: NetEnvironment }
  | { ok: false; error: string };

/**
 * Validates and normalizes an unknown parsed JSON object into a canonical NetEnvironment.
 * Guarantees backward compatibility with older JSON versions by populating missing fields
 * with safe defaults (e.g., pool.hidden = false, rule.ignored = false, rule.done = false).
 */
export function validateAndNormalizeEnvironment(
  raw: unknown,
  fallbackName?: string
): ValidationResult {
  if (!isRecord(raw)) {
    return { ok: false, error: 'Корневой элемент JSON должен быть объектом.' };
  }

  if (!Array.isArray(raw.pools)) {
    return { ok: false, error: 'Отсутствует или некорректно обязательное поле "pools" (ожидается массив).' };
  }

  if (!Array.isArray(raw.rules)) {
    return { ok: false, error: 'Отсутствует или некорректно обязательное поле "rules" (ожидается массив).' };
  }

  const pools: DevicePool[] = [];
  for (let i = 0; i < raw.pools.length; i++) {
    const res = normalizePool(raw.pools[i], i);
    if (res.error || !res.pool) {
      return { ok: false, error: res.error || `Некорректный пул pools[${i}].` };
    }
    pools.push(res.pool);
  }

  const rules: ConnectivityRule[] = [];
  for (let i = 0; i < raw.rules.length; i++) {
    const res = normalizeRule(raw.rules[i], i);
    if (res.error || !res.rule) {
      return { ok: false, error: res.error || `Некорректное правило rules[${i}].` };
    }
    rules.push(res.rule);
  }

  const rawId = typeof raw.id === 'string' ? raw.id.trim() : '';
  const rawName = typeof raw.name === 'string' ? raw.name.trim() : '';
  const name = rawName || (fallbackName ? fallbackName.replace(/\.(json|enc)$/i, '') : '') || 'Новое окружение';

  const env: NetEnvironment = {
    id: rawId || generateEnvId(),
    name,
    updatedAt:
      typeof raw.updatedAt === 'string' && raw.updatedAt.trim()
        ? raw.updatedAt
        : new Date().toISOString(),
    pools,
    rules,
  };

  if (typeof raw.description === 'string' && raw.description.trim()) {
    env.description = raw.description.trim();
  }

  if (Array.isArray(raw.groups)) {
    const cleanGroups = raw.groups
      .filter((g): g is string => typeof g === 'string' && Boolean(g.trim()))
      .map((g) => g.trim());
    if (cleanGroups.length > 0) {
      env.groups = Array.from(new Set(cleanGroups));
    }
  }

  const layout = normalizeLayout(raw.layout);
  if (layout) {
    env.layout = layout;
  }

  return { ok: true, env };
}

/**
 * Normalizes an existing in-memory NetEnvironment before serialization / encryption
 * so every saved file always includes default values for fields introduced in newer versions.
 */
export function normalizeEnvironmentForSave(env: NetEnvironment): NetEnvironment {
  const result = validateAndNormalizeEnvironment(env, env.name);
  if (result.ok) {
    return result.env;
  }
  return {
    ...env,
    pools: env.pools.map((p) => ({ ...p, hidden: Boolean(p.hidden) })),
    rules: env.rules.map((r) => ({
      ...r,
      done: Boolean(r.done),
      verified: Boolean(r.verified),
      ignored: Boolean(r.ignored),
    })),
  };
}

export function parseEnvironmentJsonText(
  text: string,
  fallbackName?: string
): ValidationResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return { ok: false, error: `Ошибка синтаксиса JSON: ${detail}` };
  }
  return validateAndNormalizeEnvironment(parsed, fallbackName);
}
