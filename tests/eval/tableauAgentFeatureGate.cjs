/* eslint-disable @typescript-eslint/explicit-function-return-type, @typescript-eslint/no-require-imports */

const { readFileSync } = require('fs');
const path = require('path');

// Feature defaults live in src/features/featureDefaults.ts; parse them without compiling TypeScript.
const features = Object.fromEntries(
  [
    ...readFileSync(
      path.join(__dirname, '../../src/features/featureDefaults.ts'),
      'utf-8',
    ).matchAll(/'([a-z0-9-]+)': (true|false)/g),
  ].map(([, name, value]) => [name, value === 'true']),
);

// Forces tableau-agent-tools on; every other flag keeps its default value.
class TableauAgentFeatureGate {
  async isFeatureEnabled(featureName) {
    return featureName === 'tableau-agent-tools' || Boolean(features[featureName]);
  }
}

module.exports = { FeatureGateProvider: TableauAgentFeatureGate };
