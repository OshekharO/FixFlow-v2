import type { Context } from 'hono';
import type { AppEnv } from './env.js';
import type { AuthInstance } from './services/auth.js';
import type { IdentityStore } from './services/identity/store.js';
import type { RequestsStore } from './services/requests/store.js';
import type { WorkOrdersStore } from './services/work-orders/store.js';
import type { LocationsStore } from './services/locations/store.js';
import type { AssetsStore } from './services/assets/store.js';
import type { PreventiveMaintenanceStore } from './services/preventive-maintenance/store.js';
import type { AutomationRulesStore } from './services/automation/store.js';
import type { AutomationEngine } from './services/automation/engine.js';
import type { NotificationsStore } from './services/notifications/store.js';
import type { AuthMailer } from './services/mailer.js';

/**
 * Dependency injection surface for createApp(). Production defaults are
 * built from env (see index.ts); tests inject a memory identity store, a
 * memory-adapter Better Auth instance, or a stub session resolver.
 */
export interface AppDeps {
  /** Resolve the identity store for this env, or null to fail closed (503). */
  getStore?: ((env: AppEnv['Bindings']) => IdentityStore | null) | undefined;
  /** Resolve the maintenance-requests store for this env, or null to fail closed (503). */
  getRequestsStore?: ((env: AppEnv['Bindings']) => RequestsStore | null) | undefined;
  /** Resolve the work-orders store for this env, or null to fail closed (503). */
  getWorkOrdersStore?: ((env: AppEnv['Bindings']) => WorkOrdersStore | null) | undefined;
  /** Resolve the locations store for this env, or null to fail closed (503). */
  getLocationsStore?: ((env: AppEnv['Bindings']) => LocationsStore | null) | undefined;
  /** Resolve the assets store for this env, or null to fail closed (503). */
  getAssetsStore?: ((env: AppEnv['Bindings']) => AssetsStore | null) | undefined;
  /** Resolve the preventive maintenance store for this env, or null to fail closed (503). */
  getPreventiveMaintenanceStore?: (env: AppEnv['Bindings']) => PreventiveMaintenanceStore | null;
  /** Resolve the automation-rules store for this env, or null to fail closed (503). */
  getAutomationRulesStore?: (env: AppEnv['Bindings']) => AutomationRulesStore | null;
  /** Resolve the automation engine for this env, or null to fail closed (503). */
  getAutomationEngine?: (env: AppEnv['Bindings']) => AutomationEngine | null;
  /** Resolve the notifications store for this env, or null to fail closed (503). */
  getNotificationsStore?: (env: AppEnv['Bindings']) => NotificationsStore | null;
  /** Resolve a Better Auth instance for this request. */
  getAuth?: ((c: Context<AppEnv>) => Promise<AuthInstance> | AuthInstance) | undefined;
  /** Resolve the auth mailer for this env. */
  getMailer?: ((env: AppEnv['Bindings']) => AuthMailer) | undefined;
  /**
   * Test-only session shortcut: resolve the authenticated user id directly
   * (skips Better Auth getSession). Never set in production wiring.
   */
  resolveUserId?: ((c: Context<AppEnv>) => Promise<string | null>) | undefined;
  rateLimits?:
    | {
        authPerMinute?: number | undefined;
        apiPerMinute?: number | undefined;
      }
    | undefined;
  now?: (() => number) | undefined;
}
