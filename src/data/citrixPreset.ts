import { NetEnvironment } from '../types';

const modules = import.meta.glob('../../net_environments/*.json', {
  eager: true,
  import: 'default',
}) as Record<string, NetEnvironment>;

const parsedBuiltIns = Object.entries(modules).map(([path, mod]) => {
  const fileName = path.split('/').pop() || 'environment.json';
  const fallbackName = fileName.replace(/\.json$/i, '') || 'environment';
  const env: NetEnvironment = {
    ...mod,
    id: mod.id || fallbackName,
    name: mod.name || fallbackName,
    pools: Array.isArray(mod.pools) ? mod.pools : [],
    rules: Array.isArray(mod.rules) ? mod.rules : [],
    updatedAt: mod.updatedAt || new Date().toISOString(),
  };
  return { env, fileName };
});

export const BUILT_IN_FILE_NAMES: Record<string, string> = Object.fromEntries(
  parsedBuiltIns.map(({ env, fileName }) => [env.id, fileName])
);

export const BUILT_IN_ENVIRONMENTS: NetEnvironment[] = parsedBuiltIns
  .map(({ env }) => env)
  .sort((a, b) => a.name.localeCompare(b.name, 'ru'));
