import { NetEnvironment } from '../types';

const modules = import.meta.glob('../../net_environments/*.json', {
  eager: true,
  import: 'default',
}) as Record<string, NetEnvironment>;

export const BUILT_IN_ENVIRONMENTS: NetEnvironment[] = Object.entries(modules)
  .map(([path, mod]) => {
    const fallbackName = path.split('/').pop()?.replace(/\.json$/i, '') || 'environment';
    return {
      ...mod,
      id: mod.id || fallbackName,
      name: mod.name || fallbackName,
      pools: Array.isArray(mod.pools) ? mod.pools : [],
      rules: Array.isArray(mod.rules) ? mod.rules : [],
      updatedAt: mod.updatedAt || new Date().toISOString(),
    };
  })
  .sort((a, b) => a.name.localeCompare(b.name, 'ru'));
