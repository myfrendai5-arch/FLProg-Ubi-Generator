export type PortRole = 'input' | 'output' | 'parameter' | 'variable';
export type SectionKey = 'declare' | 'setup' | 'loop' | 'functions';
export type DiagnosticLevel = 'error' | 'warning' | 'info';

export interface BlockPort {
  id: string;
  name: string;
  label: string;
  type: string;
  declarationType?: string;
  role: PortRole;
  defaultValue: string;
  comment: string;
  enabled: boolean;
  source: 'variable' | 'define' | 'manual';
  declarationId?: string;
  position: number;
}

export interface Declaration {
  id: string;
  raw: string;
  kind: 'include' | 'define' | 'statement' | 'type' | 'comment';
  name?: string;
  value?: string;
  position: number;
}

export interface BlockSections {
  declare: string;
  setup: string;
  loop: string;
  functions: string;
}

export interface BlockSettings {
  enableInput: boolean;
  isolateLoop: boolean;
  allowMultipleInstances: boolean;
  parameterSnapshots: boolean;
}

export interface BlockProject {
  schemaVersion: 1;
  id: string;
  fileName: string;
  source: string;
  name: string;
  label: string;
  author: string;
  version: string;
  category: string;
  description: string;
  ports: BlockPort[];
  declarations: Declaration[];
  sections: BlockSections;
  settings: BlockSettings;
  updatedAt: number;
}

export interface Diagnostic {
  id: string;
  level: DiagnosticLevel;
  title: string;
  detail: string;
  section?: SectionKey;
  line?: number;
  portId?: string;
}

export interface ParseResult {
  project: BlockProject;
  diagnostics: Diagnostic[];
}

export interface ExportResult {
  xml: string;
  bytes: number;
  diagnostics: Diagnostic[];
  checks: Array<{ label: string; ok: boolean; detail: string }>;
}
