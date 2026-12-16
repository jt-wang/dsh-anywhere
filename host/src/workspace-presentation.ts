/** DSH stores the default directory name as its title; keep renamed and other workspaces unchanged. */
export function workspaceDisplayName(name: string, path: string, defaultName = 'Default workspace'): string {
  return name === 'default-workspace' && /[\\/]deepseek-harness[\\/]default-workspace[\\/]?$/.test(path) ? defaultName : name;
}
