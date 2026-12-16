import { describe, expect, it } from 'vitest';
import {
  detectSlaBreach,
  extractEscalateActions,
  extractNotifyActions,
  extractTechnicianSuggestions,
} from './automation-lifecycle.js';
import type { RuleAction, SlaPolicySnapshot } from './schemas/automation.js';
import type { RuleSubjectRequest } from './schemas/automation.js';

const NOW = '2026-01-15T13:00:00Z'; // 5 days + 1h after creation (both response & resolution breached)
const RESPONSE_ONLY_NOW = '2026-01-12T12:00:00Z'; // 2 days after creation (response breached, resolution not yet)

function makeRequest(overrides: Partial<RuleSubjectRequest> = {}): RuleSubjectRequest {
  return {
    id: 'req-1',
    organizationId: 'org-1',
    requesterMembershipId: 'mem-1',
    assigneeMembershipId: null,
    category: 'general',
    priority: 'medium',
    prioritySource: null,
    status: 'submitted',
    source: null,
    slaPolicyId: null,
    slaDueAt: null,
    slaState: 'on_track',
    firstResponseAt: null,
    requestedDueAt: null,
    createdAt: '2026-01-10T12:00:00Z', // 5 days before NOW
    updatedAt: '2026-01-10T12:00:00Z',
    ...overrides,
  };
}

function makePolicy(overrides: Partial<SlaPolicySnapshot> = {}): SlaPolicySnapshot {
  return {
    id: 'pol-1',
    organizationId: 'org-1',
    name: 'Standard',
    priority: 'medium',
    categoryId: null,
    responseHours: 24,
    resolutionHours: 120, // 5 days
    escalationHours: 24,
    isActive: true,
    ...overrides,
  };
}

/** --- detectSlaBreach with firstResponseAt --- */

describe('detectSlaBreach', () => {
  it('does not report response breach when first response was made before deadline', () => {
    const request = makeRequest({
      firstResponseAt: '2026-01-11T12:00:00Z', // 1 day after creation, within 24h response SLA
    });
    // Response met (first response made), resolution not yet breached (1 day < 5 days)
    const result = detectSlaBreach(request, RESPONSE_ONLY_NOW, [makePolicy()]);
    expect(result.breached).toBe(false);
    expect(result.kind).toBeNull();
  });

  it('reports response breach when no first response and response deadline passed', () => {
    const request = makeRequest({
      firstResponseAt: null,
    });
    // Created 2 days ago, response SLA is 24h → response deadline passed, resolution not yet
    const result = detectSlaBreach(request, RESPONSE_ONLY_NOW, [makePolicy()]);
    expect(result.breached).toBe(true);
    expect(result.kind).toBe('response');
    expect(result.hoursOverdue).toBeGreaterThan(0);
  });

  it('reports resolution breach when resolution deadline passed regardless of first response', () => {
    const request = makeRequest({
      firstResponseAt: '2026-01-11T12:00:00Z',
      status: 'in_progress',
    });
    // Created 5 days ago, resolution SLA is 120h (5 days) → resolution deadline reached
    const result = detectSlaBreach(request, NOW, [makePolicy()]);
    expect(result.breached).toBe(true);
    expect(result.kind).toBe('resolution');
  });

  it('does not report breach when request is verified_closed', () => {
    const request = makeRequest({
      status: 'verified_closed',
      firstResponseAt: null,
    });
    const result = detectSlaBreach(request, NOW, [makePolicy()]);
    expect(result.breached).toBe(false);
    expect(result.kind).toBeNull();
  });

  it('returns null when no applicable SLA policy', () => {
    const request = makeRequest({
      priority: 'critical', // no policy for critical
    });
    const result = detectSlaBreach(request, NOW, [makePolicy({ priority: 'medium' })]);
    expect(result.breached).toBe(false);
    expect(result.kind).toBeNull();
    expect(result.policyId).toBeNull();
  });
});

/** --- extractTechnicianSuggestions --- */

describe('extractTechnicianSuggestions', () => {
  it('extracts suggest_technician actions with reasons', () => {
    const actions: RuleAction[] = [
      { action: 'set_category', category: 'hvac' },
      { action: 'suggest_technician', reason: 'HVAC specialist needed' },
      { action: 'notify', type: 'request.assigned', title: 'Assigned', body: null },
      { action: 'suggest_technician', reason: 'Emergency response' },
    ];
    const suggestions = extractTechnicianSuggestions(actions);
    expect(suggestions).toHaveLength(2);
    expect(suggestions[0]!.reason).toBe('HVAC specialist needed');
    expect(suggestions[1]!.reason).toBe('Emergency response');
  });

  it('returns empty array when no suggest_technician actions', () => {
    const actions: RuleAction[] = [
      { action: 'set_priority', priority: 'high', source: 'automated' },
      { action: 'notify', type: 'request.status_changed', title: 'Changed', body: null },
    ];
    const suggestions = extractTechnicianSuggestions(actions);
    expect(suggestions).toHaveLength(0);
  });
});

/** --- extractEscalateActions --- */

describe('extractEscalateActions', () => {
  it('extracts escalate actions with target role and reason', () => {
    const actions: RuleAction[] = [
      { action: 'escalate', toRole: 'facility_manager', reason: 'SLA breach' },
      { action: 'escalate', toRole: 'org_admin', reason: 'Critical priority' },
    ];
    const escalations = extractEscalateActions(actions);
    expect(escalations).toHaveLength(2);
    expect(escalations[0]!.toRole).toBe('facility_manager');
    expect(escalations[0]!.reason).toBe('SLA breach');
    expect(escalations[1]!.toRole).toBe('org_admin');
    expect(escalations[1]!.reason).toBe('Critical priority');
  });

  it('returns empty array when no escalate actions', () => {
    const actions: RuleAction[] = [{ action: 'set_category', category: 'general' }];
    const escalations = extractEscalateActions(actions);
    expect(escalations).toHaveLength(0);
  });
});

/** --- extractNotifyActions --- */

describe('extractNotifyActions', () => {
  it('extracts notify actions with recipient role', () => {
    const actions: RuleAction[] = [
      {
        action: 'notify',
        type: 'sla.breached',
        title: 'SLA Breached',
        body: 'Request has breached SLA',
        recipientRole: 'facility_manager',
      },
      {
        action: 'notify',
        type: 'request.assigned',
        title: 'Assigned',
        body: null,
      },
    ];
    const notifies = extractNotifyActions(actions);
    expect(notifies).toHaveLength(2);
    expect(notifies[0]!.type).toBe('sla.breached');
    expect(notifies[0]!.recipientRole).toBe('facility_manager');
    expect(notifies[1]!.recipientRole).toBeUndefined();
  });
});
