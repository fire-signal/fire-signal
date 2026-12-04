/**
 * Public types of the Fire Platform APIs (track, identify, incidents, flags).
 */

export interface PlatformCallOptions {
  tags?: string[];
  params?: Record<string, string>;
}

export interface TrackPayload {
  occurredAt?: string;
  user?: { id: string };
  company?: { id: string };
  properties?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface IdentifyTraits {
  [key: string]: unknown;
}

export interface IncidentReportPayload {
  title?: string;
  code: string;
  fingerprint: string;
  severity: 'P1' | 'P2' | 'P3' | 'P4';
  message?: string;
  metadata?: Record<string, unknown>;
  occurredAt?: string;
}

export interface FlagsContext {
  user?: { id: string };
  company?: { id: string };
  traits?: Record<string, unknown>;
}

export interface FlagDecision<T = unknown> {
  key: string;
  enabled: boolean;
  variantKey?: string;
  value?: T;
  reason?: string;
  fetchedAt: string;
}

/** Where platform requests go, resolved from a fire:// URL. */
export interface PlatformTarget {
  apiKey: string;
  host: string;
  protocol: 'http' | 'https';
}
