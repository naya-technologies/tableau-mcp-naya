---
sidebar_position: 8
---

# Feature Flags

Control available features during development via environment variables or a cloud-based feature flag service.

## Provider Selection

The feature gate system supports two providers, selected via the `FEATURE_GATE_PROVIDER` environment variable:

- **`server`** (default): Feature flags with defaults in `featureDefaults.ts`, overridable via upper-case environment variables (e.g. `MCP-APPS`). Intended for on-premise Tableau Server deployments.
- **`cloud`**: Cloud-based feature flag service. Currently returns `false` for all features.

## Configuration

### Server Provider (Environment Variables)

Every feature has a default value defined in `src/features/featureDefaults.ts` (this replaces the old `features.json`). Override any feature with an environment variable named after it in UPPER CASE, e.g. `MCP-APPS=true`. The underscore spelling (`MCP_APPS=true`) is accepted too, for shells that do not allow hyphens in names. Accepted values: `true/false`, `1/0`, `yes/no`, `on/off`.

| Feature | Environment variable | Default |
| --- | --- | --- |
| `mcp-apps` | `MCP-APPS` | `false` |
| `interactive-viz` | `INTERACTIVE-VIZ` | `false` |
| `mcp-apps-for-claude` | `MCP-APPS-FOR-CLAUDE` | `false` |
| `datasource-authoring` | `DATASOURCE-AUTHORING` | `false` |
| `flow-read-tools` | `FLOW-READ-TOOLS` | `true` |
| `flow-write-tools` | `FLOW-WRITE-TOOLS` | `true` |
| `knowledge-tools` | `KNOWLEDGE-TOOLS` | `false` |
| `knowledge-write-tools` | `KNOWLEDGE-WRITE-TOOLS` | `false` |
| `view-file-mode` | `VIEW-FILE-MODE` | `false` |
| `view-data-file-mode` | `VIEW-DATA-FILE-MODE` | `false` |
| `workbook-file-mode` | `WORKBOOK-FILE-MODE` | `true` |
| `view-all-data` | `VIEW-ALL-DATA` | `false` |
| `skills-over-mcp` | `SKILLS-OVER-MCP` | `false` |
| `authoring-with-slack` | `AUTHORING-WITH-SLACK` | `false` |
| `activity-log` | `ACTIVITY-LOG` | `false` |
| `admin-tools` | `ADMIN-TOOLS` | `false` |
| `mcp-wildcard-scope` | `MCP-WILDCARD-SCOPE` | `true` |
| `mcp-protocol-2026` | `MCP-PROTOCOL-2026` | `false` |
| `scope-groupings` | `SCOPE-GROUPINGS` | `false` |
| `tableau-agent-tools` | `TABLEAU-AGENT-TOOLS` | `false` |
| `multi-target-querying` | `MULTI-TARGET-QUERYING` | `false` |

## Usage in Code

```typescript
import { getFeatureGate } from './features/init.js';

if (getFeatureGate().isFeatureEnabled('mcpapps')) {
  // MCP Apps logic here
}
```

## Behavior

- **Lazy initialization:** Feature gate loads config on first access
- **Unknown features:** Disabled by default
- **Invalid env value:** The default is used and a warning is logged

## Adding a New Feature Flag

1. Add the feature name and default value to `src/features/featureDefaults.ts` (for server provider)
2. Use `getFeatureGate().isFeatureEnabled('your-feature')` in your code
3. No code changes needed to enable/disable - just set the environment variable (server provider) or the cloud service configuration (cloud provider)
