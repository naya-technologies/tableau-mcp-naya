import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import { querySchema } from '../sdks/tableau/apis/vizqlDataServiceApi.js';
import { analyzeInput, installFriendlyInputValidation } from './friendlyInputValidation.js';

// testSetup.ts mocks McpServer globally; these tests need the real SDK validation path.
vi.unmock('@modelcontextprotocol/sdk/server/mcp.js');

const region = { fieldCaption: 'Region' };
const validSet = { field: region, filterType: 'SET', values: ['West'] };
const validMin = {
  field: { fieldCaption: 'Sales' },
  filterType: 'QUANTITATIVE_NUMERICAL',
  quantitativeFilterType: 'MIN',
  min: 1,
};

const paramsSchema = {
  datasourceLuid: z.string(),
  query: querySchema,
  limit: z.number().int().min(1).optional(),
};

function argsWithThirdFilter(filter: unknown): Record<string, unknown> {
  return {
    datasourceLuid: 'ds-1',
    query: { fields: [region], filters: [validSet, validMin, filter] },
  };
}

async function callTool(args: Record<string, unknown>): Promise<{ text: string; ran: boolean }> {
  let ran = false;
  const server = new McpServer({ name: 'test', version: '0.0.0' }, { capabilities: { tools: {} } });
  installFriendlyInputValidation(server);
  server.registerTool('query-datasource', { inputSchema: paramsSchema }, async () => {
    ran = true;
    return { content: [{ type: 'text', text: 'ok' }] };
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test-client', version: '0.0.0' });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  try {
    const result = await client.callTool({ name: 'query-datasource', arguments: args });
    const text = (result.content as Array<{ text: string }>)[0].text;
    return { text: result.isError ? text : 'OK', ran };
  } finally {
    await client.close();
    await server.close();
  }
}

describe('friendly tool input validation', () => {
  it('explains a DATE filter sent with "values" (the customer error)', async () => {
    const { text, ran } = await callTool(
      argsWithThirdFilter({
        field: { fieldCaption: 'Order Date' },
        filterType: 'DATE',
        dateRangeType: 'LAST',
        periodType: 'YEARS',
        values: ['2024'],
      }),
    );

    expect(ran).toBe(false);
    expect(text).toContain("Invalid arguments for tool 'query-datasource'. The tool was NOT run.");
    expect(text).toContain('call the tool again');
    expect(text).toContain("At `query.filters[2]`: Key(s) not allowed here: 'values'");
    expect(text).toContain('Allowed keys: field, context, filterType, periodType');
    expect(text).toContain('dateRangeType: "LAST"');
  });

  it('points at the bad element of a SET filter with mixed value types', async () => {
    const { text } = await callTool(
      argsWithThirdFilter({ field: region, filterType: 'SET', values: ['East', 1] }),
    );

    expect(text).toContain('At `query.filters[2].values`');
    expect(text).toContain('string[] | number[] | boolean[]');
    expect(text).toContain('Received: ["East",1]');
    expect(text).not.toContain('unionErrors');
  });

  it('lists the allowed variants for an unknown filterType', async () => {
    const { text } = await callTool(
      argsWithThirdFilter({ field: region, filterType: 'IN', values: ['East'] }),
    );

    expect(text).toContain('At `query.filters[2]`: No allowed variant has filterType="IN"');
    expect(text).toContain('filterType: "SET"');
    expect(text).toContain('filterType: "MATCH"');
    expect(text).toContain('filterType: "QUANTITATIVE_NUMERICAL"');
  });

  it('lists the sub-variants when a QUANTITATIVE filter is missing its sub-type', async () => {
    const { text } = await callTool(
      argsWithThirdFilter({
        field: { fieldCaption: 'Sales' },
        filterType: 'QUANTITATIVE_NUMERICAL',
        min: 1,
        max: 5,
      }),
    );

    expect(text).toContain(
      'At `query.filters[2].quantitativeFilterType`: Required key \'quantitativeFilterType\' is missing. Use one of: "RANGE" | "MIN" | "MAX" | "ONLY_NULL" | "ONLY_NON_NULL" ("RANGE" fits the other keys you sent).',
    );
    expect(text).toContain('quantitativeFilterType: "RANGE", min: number, max: number');
  });

  it('explains a missing required argument and a wrong scalar type', async () => {
    const { text } = await callTool({ query: { fields: [region] }, limit: 0 });

    expect(text).toContain('At `datasourceLuid`: Required value is missing. Expected: string.');
    expect(text).toContain('At `limit`');
    expect(text).toContain('Received: 0');
  });

  it('leaves valid calls untouched', async () => {
    const { text, ran } = await callTool(argsWithThirdFilter(validSet));

    expect(text).toBe('OK');
    expect(ran).toBe(true);
  });

  it('returns no problems for valid input', () => {
    expect(analyzeInput(z.object(paramsSchema), argsWithThirdFilter(validMin))).toEqual([]);
  });

  it('installs only once per server', () => {
    const server = new McpServer({ name: 'test', version: '0.0.0' });
    installFriendlyInputValidation(server);
    const first = (server as unknown as { validateToolInput: unknown }).validateToolInput;
    installFriendlyInputValidation(server);
    expect((server as unknown as { validateToolInput: unknown }).validateToolInput).toBe(first);
  });
});
