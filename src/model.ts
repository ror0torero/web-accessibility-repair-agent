export type Impact = 'minor' | 'moderate' | 'serious' | 'critical' | null;
export type Action = 'associate-label' | 'name-button' | 'set-language' | 'native-button';
export type Stage = 'inspect' | 'audit' | 'map' | 'plan' | 'stage' | 'verify' | 'review';
export type State = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface Intent {
  action: Action;
  target: string;
  reference?: string;
  name?: string;
}

export interface Route {
  route: string;
  file: string;
  state: 'default' | 'details-open';
  viewport: 'desktop' | 'narrow';
  language?: 'en' | 'hi';
  intents: Intent[];
}

export interface JobRequest {
  workspace: string;
  route: string;
  state: Route['state'];
  viewport: Route['viewport'];
  planner: 'deterministic' | 'optional';
}

export interface Location {
  file: string;
  start: number;
  end: number;
  line: number;
}

export interface Finding {
  id: string;
  rule: string;
  impact: Impact;
  summary: string;
  target: string[];
  html: string;
  elementId: string | null;
  domId?: string | null;
  wcag: string[];
  locations?: Location[];
  disposition?: 'manual' | 'candidate';
  nextStep?: string;
}

export interface Scan {
  route: string;
  state: Route['state'];
  viewport: Route['viewport'];
  axeVersion: string;
  browserVersion: string;
  findings: Finding[];
  incomplete: Finding[];
  aria: string;
  runtimeErrors: string[];
}

export interface Check {
  name: string;
  passed: boolean;
  evidence: string;
}

export interface Edit {
  start: number;
  end: number;
  was: string;
  replacement: string;
}

export interface Candidate {
  id: string;
  action: Action;
  findingId: string;
  file: string;
  patch: string;
  patchHash: string;
  planner: 'deterministic' | 'provider' | 'fallback';
  status: 'verified' | 'blocked';
  changed: Scan | null;
  checks: Check[];
  added: Finding[];
}

export interface Step {
  stage: Stage;
  input: string;
  outcome: string;
  ms: number;
}

export interface Report {
  schema: 1;
  jobId: string;
  attempt: number;
  createdAt: string;
  request: JobRequest;
  baselineHash: string;
  baseline: Scan;
  candidates: Candidate[];
  steps: Step[];
  planner: Candidate['planner'];
  plannerNote: string;
  manualEvidence: string[];
  sourceWarnings?: string[];
}

export class AppError extends Error {
  code: string;
  status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export const limits = Object.freeze({
  sourceBytes: 256 * 1024,
  manifestBytes: 32 * 1024,
  routes: 12,
  proposals: 4,
  jobMs: 60_000,
  scanMs: 12_000,
  providerMs: 2_500,
  leaseMs: 90_000,
  attempts: 3,
  outstanding: 16,
  reportBytes: 768 * 1024
});
