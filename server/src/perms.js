// Same role/permission model as the website (state-manager.js permDefaults / canDo), enforced on the server.
const ACTIONS = ['view', 'create', 'edit', 'delete', 'approve', 'export'];
const ROLES = ['Global Admin', 'Tenant Admin', 'Agent/User', 'Centora Staff', 'CFCICI Staff', 'Owner'];
const ALL_MODS = ['website', 'admin', 'dashboard', 'user', 'permission', 'items', 'stock', 'pricing', 'invoices', 'reports', 'customers', 'audit'];
const full = mods => Object.fromEntries(mods.map(m => [m, ACTIONS.slice()]));
export const DEFAULT_PERMS = {
  'Global Admin': full(ALL_MODS),
  'Tenant Admin': full(['dashboard', 'user', 'permission', 'items', 'stock', 'pricing', 'invoices', 'reports', 'audit']),
  'Agent/User': { website: ['view', 'create'] },
  'Centora Staff': full(['dashboard', 'items', 'stock', 'pricing', 'invoices', 'reports']),
  'CFCICI Staff': full(['dashboard', 'user', 'invoices', 'reports']),
  'Owner': { dashboard: ['view'] }
};
export function permRoleOf(user) {
  if (!user) return null;
  if (user.isAdmin) return 'Global Admin';
  return ROLES.includes(user.role) ? user.role : 'Agent/User';
}
export function makeCan(user, settings) {
  const role = permRoleOf(user);
  const perms = (settings && settings.rolePerms) || DEFAULT_PERMS;
  return (mod, action = 'view') => {
    if (!role) return false;
    if (role === 'Global Admin') return true;
    const p = perms[role] || {};
    return (p[mod] || []).includes(action) || (mod !== 'website' && mod !== 'admin' && (p.admin || []).includes(action));
  };
}
