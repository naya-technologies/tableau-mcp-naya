import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../config.js', () => ({
  getConfig: vi.fn(() => ({
    featureGate: { provider: 'server' },
  })),
}));

import { getConfig } from '../config.js';
import * as loggerModule from '../logging/logger.js';
import { featureDefaults } from './featureDefaults.js';
import { getFeatureGate, initializeFeatureGate, resetFeatureGate } from './init.js';
import { featureGateProviderSchema, isFeatureGateProvider } from './types.js';

beforeEach(() => {
  vi.spyOn(loggerModule, 'log').mockImplementation(() => {});
});

describe('FeatureGate', () => {
  beforeEach(() => {
    resetFeatureGate();
    vi.clearAllMocks();
    vi.mocked(getConfig).mockReturnValue({ featureGate: { provider: 'server' } } as any);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe('defaults', () => {
    it('uses the default value of every feature when no env var is set', async () => {
      const gate = getFeatureGate();
      for (const [name, value] of Object.entries(featureDefaults)) {
        await expect(gate.isFeatureEnabled(name)).resolves.toBe(value);
      }
    });

    it('has mcp-apps disabled and flow-read-tools enabled by default', async () => {
      const gate = getFeatureGate();
      await expect(gate.isFeatureEnabled('mcp-apps')).resolves.toBe(false);
      await expect(gate.isFeatureEnabled('flow-read-tools')).resolves.toBe(true);
    });

    it('returns false for unknown features', async () => {
      const gate = getFeatureGate();
      await expect(gate.isFeatureEnabled('unknown-feature')).resolves.toBe(false);
    });
  });

  describe('environment overrides', () => {
    it('enables a feature through the upper-case MCP-APPS variable', async () => {
      vi.stubEnv('MCP-APPS', 'true');
      await expect(getFeatureGate().isFeatureEnabled('mcp-apps')).resolves.toBe(true);
    });

    it('accepts the underscore spelling MCP_APPS', async () => {
      vi.stubEnv('MCP_APPS', 'true');
      await expect(getFeatureGate().isFeatureEnabled('mcp-apps')).resolves.toBe(true);
    });

    it('can disable a feature that is enabled by default', async () => {
      vi.stubEnv('FLOW-READ-TOOLS', 'false');
      await expect(getFeatureGate().isFeatureEnabled('flow-read-tools')).resolves.toBe(false);
    });

    it.each([
      ['TRUE', true],
      ['1', true],
      ['yes', true],
      ['on', true],
      ['FALSE', false],
      ['0', false],
      ['no', false],
      ['off', false],
    ])('parses %s', async (raw, expected) => {
      vi.stubEnv('ADMIN-TOOLS', raw);
      await expect(getFeatureGate().isFeatureEnabled('admin-tools')).resolves.toBe(expected);
    });

    it('falls back to the default and warns on an invalid value', async () => {
      vi.stubEnv('ADMIN-TOOLS', 'maybe');
      await expect(getFeatureGate().isFeatureEnabled('admin-tools')).resolves.toBe(
        featureDefaults['admin-tools'],
      );
      expect(loggerModule.log).toHaveBeenCalledWith(
        expect.objectContaining({ level: 'warning', logger: 'featureGate' }),
      );
    });

    it('ignores empty values', async () => {
      vi.stubEnv('MCP-APPS', '');
      await expect(getFeatureGate().isFeatureEnabled('mcp-apps')).resolves.toBe(false);
    });
  });

  describe('provider selection', () => {
    it('uses the server provider by default', async () => {
      vi.stubEnv('MCP-APPS', 'true');
      initializeFeatureGate();
      await expect(getFeatureGate().isFeatureEnabled('mcp-apps')).resolves.toBe(true);
    });

    it('falls back to the server provider when the custom provider module fails to load', async () => {
      vi.stubEnv('MCP-APPS', 'true');
      vi.mocked(getConfig).mockReturnValue({
        featureGate: {
          provider: 'custom',
          providerConfig: { module: './nonexistent-provider.js' },
        },
      } as any);

      initializeFeatureGate();
      await expect(getFeatureGate().isFeatureEnabled('mcp-apps')).resolves.toBe(true);
    });

    it('falls back to the server provider on config error', async () => {
      vi.stubEnv('MCP-APPS', 'true');
      vi.mocked(getConfig).mockImplementation(() => {
        throw new Error('Config error');
      });

      initializeFeatureGate();
      await expect(getFeatureGate().isFeatureEnabled('mcp-apps')).resolves.toBe(true);
    });

    it('exposes an async isFeatureEnabled that must be awaited', async () => {
      const pending = getFeatureGate().isFeatureEnabled('mcp-apps');
      expect(pending).toBeInstanceOf(Promise);
      await expect(pending).resolves.toBe(false);
    });
  });

  describe('Feature Gate Provider Types', () => {
    describe('featureGateProviderSchema', () => {
      it('should accept "server" as valid provider', () => {
        const result = featureGateProviderSchema.safeParse('server');
        expect(result.success).toBe(true);
      });

      it('should accept "custom" as valid provider', () => {
        const result = featureGateProviderSchema.safeParse('custom');
        expect(result.success).toBe(true);
      });

      it('should reject invalid provider values', () => {
        const result = featureGateProviderSchema.safeParse('invalid');
        expect(result.success).toBe(false);
      });

      it('should reject undefined', () => {
        const result = featureGateProviderSchema.safeParse(undefined);
        expect(result.success).toBe(false);
      });
    });

    describe('isFeatureGateProvider', () => {
      it('should return true for "server"', () => {
        expect(isFeatureGateProvider('server')).toBe(true);
      });

      it('should return true for "custom"', () => {
        expect(isFeatureGateProvider('custom')).toBe(true);
      });

      it('should return false for invalid values', () => {
        expect(isFeatureGateProvider('invalid')).toBe(false);
        expect(isFeatureGateProvider(undefined)).toBe(false);
        expect(isFeatureGateProvider(null)).toBe(false);
        expect(isFeatureGateProvider(123)).toBe(false);
      });
    });
  });
});
