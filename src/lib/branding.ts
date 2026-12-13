export const DEFAULT_APP_NAME = 'WattleDesk';

// Some existing workspaces saved a previous default as their display name.
export function customAppName(value?: string | null) {
  const name = value?.trim();
  return name && name !== 'Client Flow' && name !== 'WorkFlow' ? name : '';
}
