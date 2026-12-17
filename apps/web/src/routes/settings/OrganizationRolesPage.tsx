import { Shield } from 'lucide-react';
import { ROLE_PERMISSIONS, type PermissionKey } from '@fixflow/shared';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

const ROLE_LABELS: Record<string, string> = {
  org_admin: 'Organization Admin',
  facility_manager: 'Facility Manager',
  technician: 'Technician',
  requester: 'Requester',
};

export default function OrganizationRolesPage() {
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Roles</h1>
        <p className="mt-1 max-w-2xl text-sm text-text-secondary">
          Organization roles and the permissions they carry. Super Admin view: you can grant any
          role within your permissions.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Shield className="size-5" aria-hidden />
            Role reference
          </CardTitle>
          <CardDescription>
            Permissions shown are the union for each role. Individual members may have a subset
            based on what was granted at invitation time.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <table className="w-full text-left text-sm border-collapse">
            <thead>
              <tr className="border-b border-border">
                <th className="pb-2 text-text-secondary font-medium">Role</th>
                <th className="pb-2 text-text-secondary font-medium">Permissions</th>
              </tr>
            </thead>
            <tbody>
              {(['org_admin', 'facility_manager', 'technician', 'requester'] as const).map(
                (role) => {
                  const perms: PermissionKey[] = Array.from(
                    ROLE_PERMISSIONS[role as keyof typeof ROLE_PERMISSIONS] ?? [],
                  );
                  return (
                    <tr key={role} className="border-b border-border">
                      <td className="py-3 font-medium">{ROLE_LABELS[role]}</td>
                      <td className="py-3 text-text-secondary">
                        {perms.length > 0 ? (
                          <span className="flex flex-wrap gap-1">
                            {perms.map((p) => (
                              <span
                                key={p}
                                className="inline-flex items-center rounded-md border border-border bg-muted px-2 py-0.5 text-xs"
                              >
                                {p}
                              </span>
                            ))}
                          </span>
                        ) : (
                          <span className="text-text-muted">None</span>
                        )}
                      </td>
                    </tr>
                  );
                },
              )}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  );
}
