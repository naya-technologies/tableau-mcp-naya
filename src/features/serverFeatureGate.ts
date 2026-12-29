import { log } from '../logging/logger.js';
import { featureDefaults, featureEnvVarName } from './featureDefaults.js';
import type { FeatureGateProvider } from './featureGateProvider.js';

const TRUE_VALUES = new Set(['true', '1', 'yes', 'on']);
const FALSE_VALUES = new Set(['false', '0', 'no', 'off']);

/**
 * Parses a boolean environment value. Returns undefined when empty or unrecognized.
 */
function parseBoolean(value: string | undefined): boolean | undefined {
  const normalized = value?.trim().toLowerCase();
  if (!normalized) return undefined;
  if (TRUE_VALUES.has(normalized)) return true;
  if (FALSE_VALUES.has(normalized)) return false;
  return undefined;
}

/**
 * Server-based feature gate provider. Every feature has a default value (see featureDefaults.ts)
 * that can be overridden by an environment variable named after the feature in upper case
 * (e.g. `MCP-APPS=true`; `MCP_APPS=true` works as well where hyphens are not allowed in names).
 */
export class ServerFeatureGate implements FeatureGateProvider {
  private features: Map<string, boolean>;

  constructor() {
    this.features = this.loadFeatures();
  }

  /**
   * Check if a feature is enabled
   * @returns the env override if set, else the default; false for unknown features.
   *
   * Async to satisfy the FeatureGateProvider contract; values are resolved in the constructor.
   */
  async isFeatureEnabled(featureName: string): Promise<boolean> {
    return (
      this.features.get(featureName) ?? this.resolve(featureName, featureDefaults[featureName])
    );
  }

  private resolve(featureName: string, defaultValue: boolean | undefined): boolean {
    const envName = featureEnvVarName(featureName);
    for (const name of [envName, envName.replace(/-/g, '_')]) {
      const raw = process.env[name];
      const parsed = parseBoolean(raw);
      if (parsed !== undefined) return parsed;
      if (raw?.trim()) {
        log({
          level: 'warning',
          message: `Invalid boolean value for ${name}: '${raw}'. Using default (${defaultValue ?? false}).`,
          logger: 'featureGate',
        });
      }
    }
    return defaultValue ?? false;
  }

  private loadFeatures(): Map<string, boolean> {
    const features = new Map<string, boolean>();
    for (const [name, defaultValue] of Object.entries(featureDefaults)) {
      features.set(name, this.resolve(name, defaultValue));
    }
    log({
      level: 'info',
      message: `Loaded ${features.size} feature flag(s) from defaults and environment variables.`,
      logger: 'featureGate',
    });
    return features;
  }
}
