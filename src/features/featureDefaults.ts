/**
 * Default value of every feature flag (formerly features.json).
 * Each flag can be overridden with an environment variable named after the flag in
 * UPPER CASE, e.g. `MCP-APPS=true` (the `MCP_APPS` spelling is accepted too).
 */
export const featureDefaults: Readonly<Record<string, boolean>> = {
  'mcp-apps': false,
  'interactive-viz': false,
  'mcp-apps-for-claude': false,
  'datasource-authoring': false,
  'flow-read-tools': true,
  'flow-write-tools': true,
  'knowledge-tools': false,
  'knowledge-write-tools': false,
  'view-file-mode': false,
  'view-data-file-mode': false,
  'workbook-file-mode': true,
  'view-all-data': false,
  'skills-over-mcp': false,
  'authoring-with-slack': false,
  'activity-log': false,
  'admin-tools': false,
  'mcp-wildcard-scope': true,
  'mcp-protocol-2026': false,
  'scope-groupings': false,
  'tableau-agent-tools': false,
  'multi-target-querying': false,
};

/** Environment variable name for a feature flag: `mcp-apps` -> `MCP-APPS`. */
export function featureEnvVarName(featureName: string): string {
  return featureName.toUpperCase();
}
