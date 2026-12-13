import { createContext, useContext, ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from './AuthContext';

export type PermissionLevel = 'none' | 'read' | 'write';

export interface Role {
  id: string;
  name: string;
  description: string | null;
  is_system: boolean;
}

interface PermissionContextType {
  permissions: Record<string, PermissionLevel>;
  role: Role | null;
  loading: boolean;
  canRead: (resource: string) => boolean;
  canWrite: (resource: string) => boolean;
  isOwner: boolean;
  refetchPermissions: () => Promise<void>;
}

const PermissionContext = createContext<PermissionContextType | undefined>(undefined);

export function PermissionProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  // Staff can read their own access without needing access to Team or Settings.
  const { data, isLoading: loading, refetch } = useQuery({
    queryKey: ['access', user?.id],
    enabled: Boolean(user),
    queryFn: async () => {
      const result = await supabase.rpc<Pick<PermissionContextType, 'role' | 'permissions'>>('my_access');
      if (result.error) throw new Error(result.error.message);
      return result.data;
    },
  });
  const { role = null, permissions = {} } = data ?? {};
  const isOwner = role?.id === 'role-owner';

  const canRead = (resource: string): boolean => {
    const perm = permissions[resource];
    return perm === 'read' || perm === 'write';
  };

  const canWrite = (resource: string): boolean => {
    return permissions[resource] === 'write';
  };

  return (
    <PermissionContext.Provider value={{ 
      permissions, 
      role, 
      loading, 
      canRead, 
      canWrite, 
      isOwner,
      refetchPermissions: async () => { await refetch(); }
    }}>
      {children}
    </PermissionContext.Provider>
  );
}

export function usePermissions() {
  const context = useContext(PermissionContext);
  if (context === undefined) {
    throw new Error('usePermissions must be used within a PermissionProvider');
  }
  return context;
}
