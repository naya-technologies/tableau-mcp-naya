/**
 * naya: replaces the MCP SDK's raw zod error dump for invalid tool arguments with a message the
 * model can act on.
 *
 * The SDK validates `tools/call` arguments before the tool runs and returns zod's issue list as-is.
 * For unions of strict objects (e.g. query-datasource filters) zod v3 reports the issues of
 * whichever variant it happened to partially match, so the model is told things like
 * "Unrecognized key 'values'" for a SET filter and cannot work out what to change.
 *
 * Here we walk the schema alongside the received arguments, pick the union variant the caller
 * meant (by its literal discriminator fields such as `filterType`), and report: where the problem
 * is, what was expected, what was received, and the allowed shape. The message tells the model the
 * tool was not run and that it should fix the arguments and call it again.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';

type Path = Array<string | number>;

export type InputProblem = {
  path: Path;
  message: string;
  /** Allowed shape of the object at `path`, when known. */
  expected?: string;
  received?: unknown;
};

const MAX_RECEIVED_LENGTH = 300;
const MAX_PROBLEMS = 10;

// zod v3 type names; checked by name rather than instanceof so the check works no matter which
// entry point ('zod' or 'zod/v3') constructed the schema.
type AnySchema = z.ZodTypeAny;
const typeName = (schema: AnySchema): string =>
  (schema._def as { typeName?: string }).typeName ?? '';

function unwrap(schema: AnySchema): AnySchema {
  let current = schema;
  for (let i = 0; i < 20; i++) {
    const def = current._def as Record<string, any>;
    switch (typeName(current)) {
      case 'ZodOptional':
      case 'ZodNullable':
      case 'ZodDefault':
      case 'ZodCatch':
      case 'ZodReadonly':
      case 'ZodBranded':
        current = def.innerType ?? def.type;
        break;
      case 'ZodEffects':
        current = def.schema;
        break;
      case 'ZodLazy':
        current = def.getter();
        break;
      case 'ZodPipeline':
        current = def.in;
        break;
      default:
        return current;
    }
  }
  return current;
}

function isOptional(schema: AnySchema): boolean {
  return schema.safeParse(undefined).success;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function unionOptions(schema: AnySchema): AnySchema[] {
  const options = (schema._def as { options: AnySchema[] | Map<unknown, AnySchema> }).options;
  const list = options instanceof Map ? [...options.values()] : [...options];
  // Flatten nested unions so each candidate is a concrete shape.
  return list.flatMap((option) => {
    const inner = unwrap(option);
    return ['ZodUnion', 'ZodDiscriminatedUnion'].includes(typeName(inner))
      ? unionOptions(inner)
      : [option];
  });
}

function objectShape(schema: AnySchema): Record<string, AnySchema> {
  return (schema as z.AnyZodObject).shape;
}

function isStrictObject(schema: AnySchema): boolean {
  return (schema._def as { unknownKeys?: string }).unknownKeys === 'strict';
}

/** Literal-valued keys of an object variant, e.g. { filterType: 'SET' }. */
function literalKeys(schema: AnySchema): Record<string, unknown> {
  const inner = unwrap(schema);
  if (typeName(inner) !== 'ZodObject') return {};
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(objectShape(inner))) {
    const field = unwrap(value);
    if (typeName(field) === 'ZodLiteral') {
      result[key] = (field._def as { value: unknown }).value;
    }
  }
  return result;
}

export function describeType(schema: AnySchema, depth = 0): string {
  const inner = unwrap(schema);
  const def = inner._def as Record<string, any>;
  switch (typeName(inner)) {
    case 'ZodString':
      return 'string';
    case 'ZodNumber':
      return (def.checks ?? []).some((c: { kind: string }) => c.kind === 'int')
        ? 'integer'
        : 'number';
    case 'ZodBoolean':
      return 'boolean';
    case 'ZodLiteral':
      return JSON.stringify(def.value);
    case 'ZodEnum':
      return (def.values as string[]).map((v) => JSON.stringify(v)).join(' | ');
    case 'ZodNativeEnum':
      return Object.values(def.values as object)
        .map((v) => JSON.stringify(v))
        .join(' | ');
    case 'ZodArray': {
      const element = describeType(def.type, depth + 1);
      return element.includes(' ') ? `array of (${element})` : `${element}[]`;
    }
    case 'ZodObject':
      return depth >= 1 ? 'object' : describeObject(inner, depth + 1);
    case 'ZodUnion':
    case 'ZodDiscriminatedUnion': {
      const parts = [...new Set(unionOptions(inner).map((o) => describeType(o, depth + 1)))];
      return parts.length > 6 ? `${parts.slice(0, 6).join(' | ')} | ...` : parts.join(' | ');
    }
    case 'ZodRecord':
      return 'object';
    case 'ZodAny':
    case 'ZodUnknown':
      return 'any';
    default:
      return typeName(inner).replace(/^Zod/, '').toLowerCase() || 'value';
  }
}

export function describeObject(schema: AnySchema, depth = 0): string {
  const inner = unwrap(schema);
  const entries = Object.entries(objectShape(inner)).map(([key, value]) => {
    const optional = isOptional(value) ? '?' : '';
    return `${key}${optional}: ${describeType(value, depth + 1)}`;
  });
  return `{ ${entries.join(', ')} }`;
}

export function formatPath(path: Path): string {
  return path.reduce<string>((acc, part) => {
    if (typeof part === 'number') return `${acc}[${part}]`;
    return acc ? `${acc}.${part}` : part;
  }, '');
}

function formatReceived(value: unknown): string {
  if (value === undefined) return 'nothing (missing)';
  let text: string;
  try {
    text = JSON.stringify(value) ?? String(value);
  } catch {
    text = String(value);
  }
  return text.length > MAX_RECEIVED_LENGTH ? `${text.slice(0, MAX_RECEIVED_LENGTH)}...` : text;
}

function receivedType(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

function fromZodIssues(error: z.ZodError, basePath: Path, value: unknown): InputProblem[] {
  return error.issues.map((issue) => {
    const path = [...basePath, ...issue.path];
    const received = issue.path.reduce<unknown>(
      (acc, key) => (acc as Record<string | number, unknown> | undefined)?.[key],
      value,
    );
    return { path, message: issue.message, received };
  });
}

/**
 * Walks `schema` and `value` together and returns problems at the deepest useful location.
 * Returns an empty list when the value is valid.
 */
export function analyzeInput(schema: AnySchema, value: unknown, path: Path = []): InputProblem[] {
  const parsed = schema.safeParse(value);
  if (parsed.success) return [];

  const inner = unwrap(schema);
  const kind = typeName(inner);

  if (value === undefined && !isOptional(schema)) {
    return [{ path, message: `Required value is missing. Expected: ${describeType(schema)}.` }];
  }

  if (kind === 'ZodUnion' || kind === 'ZodDiscriminatedUnion') {
    return analyzeUnion(inner, value, path, parsed.error);
  }

  if (kind === 'ZodObject') {
    if (!isPlainObject(value)) {
      return [
        {
          path,
          message: `Expected an object but received ${receivedType(value)}.`,
          expected: describeObject(inner),
          received: value,
        },
      ];
    }
    const shape = objectShape(inner);
    const problems: InputProblem[] = [];
    if (isStrictObject(inner)) {
      const unknownKeys = Object.keys(value).filter((key) => !(key in shape));
      if (unknownKeys.length) {
        problems.push({
          path,
          message: `Key(s) not allowed here: ${unknownKeys.map((k) => `'${k}'`).join(', ')}. Allowed keys: ${Object.keys(shape).join(', ')}.`,
          expected: describeObject(inner),
        });
      }
    }
    for (const [key, fieldSchema] of Object.entries(shape)) {
      problems.push(...analyzeInput(fieldSchema, value[key], [...path, key]));
    }
    // Object-level refinements (superRefine etc.) have no child to blame.
    return problems.length ? problems : fromZodIssues(parsed.error, path, value);
  }

  if (kind === 'ZodArray') {
    if (!Array.isArray(value)) {
      return [
        {
          path,
          message: `Expected an array (${describeType(inner)}) but received ${receivedType(value)}.`,
          received: value,
        },
      ];
    }
    const element = (inner._def as { type: AnySchema }).type;
    const problems = value.flatMap((item, index) => analyzeInput(element, item, [...path, index]));
    // Length limits and similar array-level checks.
    return problems.length ? problems : fromZodIssues(parsed.error, path, value);
  }

  // Leaf value: zod's own message is precise enough; add what was expected.
  return fromZodIssues(parsed.error, path, value).map((problem) =>
    problem.path.length === path.length
      ? { ...problem, message: `${problem.message}. Expected: ${describeType(schema)}.` }
      : problem,
  );
}

function analyzeUnion(
  schema: AnySchema,
  value: unknown,
  path: Path,
  error: z.ZodError,
): InputProblem[] {
  const options = unionOptions(schema);
  const objectOptions = options.filter((o) => typeName(unwrap(o)) === 'ZodObject');
  const allowed = `Allowed shapes:\n${options.map((o) => `    - ${describeType(o)}`).join('\n')}`;

  if (!isPlainObject(value) || objectOptions.length === 0) {
    return [
      {
        path,
        message: `Value does not match any allowed type. Expected: ${describeType(schema)}.`,
        received: value,
      },
    ];
  }

  // Keep the variants whose literal discriminators (filterType, quantitativeFilterType, ...)
  // agree with what the caller sent; a discriminator the caller left out does not disqualify.
  const scored = objectOptions.map((option) => {
    const literals = literalKeys(option);
    let matched = 0;
    let conflicting = false;
    for (const [key, literal] of Object.entries(literals)) {
      if (!(key in value)) continue;
      if (value[key] === literal) matched++;
      else conflicting = true;
    }
    return { option, literals, matched, conflicting };
  });
  const candidates = scored.filter((s) => !s.conflicting);

  if (candidates.length === 0) {
    // The caller used a discriminator value that does not exist (e.g. filterType: "IN").
    const discriminators = [...new Set(scored.flatMap((s) => Object.keys(s.literals)))];
    const sent = discriminators
      .filter((key) => key in value)
      .map((key) => `${key}=${JSON.stringify(value[key])}`)
      .join(', ');
    return [
      {
        path,
        message: `No allowed variant has ${sent || 'these values'}.\n  ${allowed}`,
        received: value,
      },
    ];
  }

  const bestMatch = Math.max(...candidates.map((c) => c.matched));
  const analyzed = candidates
    .filter((c) => c.matched === bestMatch)
    .map((c) => ({ ...c, problems: analyzeInput(c.option, value, path) }))
    .sort((a, b) => a.problems.length - b.problems.length);

  const best = analyzed[0];
  if (!best || best.problems.length === 0) {
    return fromZodIssues(error, path, value);
  }

  // Several variants share the same discriminators (e.g. MATCH with startsWith / endsWith /
  // contains, or a missing sub-type): list them so the caller can pick one.
  const tied = analyzed.filter((a) => a.problems.length === best.problems.length);
  if (tied.length > 1) {
    const variants = tied.map((t) => `    - ${describeObject(t.option)}`).join('\n');
    return [
      {
        path,
        message: `Value does not match any allowed variant. Use exactly one of these shapes:\n${variants}`,
        received: value,
      },
    ];
  }

  return best.problems.map((problem) => {
    // A missing discriminator: offer every value the remaining variants allow, not just the
    // best guess, and say which one fits the other keys.
    const key = problem.path[path.length];
    if (problem.path.length === path.length + 1 && typeof key === 'string' && !(key in value)) {
      const choices = [
        ...new Set(candidates.map((c) => c.literals[key]).filter((v) => v !== undefined)),
      ];
      if (choices.length > 1) {
        return {
          ...problem,
          message: `Required key '${key}' is missing. Use one of: ${choices.map((c) => JSON.stringify(c)).join(' | ')} (${JSON.stringify(best.literals[key])} fits the other keys you sent).`,
          expected: describeObject(best.option),
        };
      }
    }
    return problem.path.length === path.length && !problem.expected
      ? { ...problem, expected: describeObject(best.option) }
      : problem;
  });
}

export function formatInputProblems(toolName: string, problems: InputProblem[]): string {
  const shown = problems.slice(0, MAX_PROBLEMS);
  const lines = shown.map((problem, index) => {
    const where = formatPath(problem.path) || '(arguments)';
    const parts = [`${index + 1}. At \`${where}\`: ${problem.message}`];
    if (problem.expected) parts.push(`   Expected shape: ${problem.expected}`);
    if ('received' in problem) parts.push(`   Received: ${formatReceived(problem.received)}`);
    return parts.join('\n');
  });
  if (problems.length > shown.length) {
    lines.push(`...and ${problems.length - shown.length} more problem(s).`);
  }
  return [
    `Invalid arguments for tool '${toolName}'. The tool was NOT run.`,
    'Fix the arguments listed below, keep everything else the same, and call the tool again.',
    '',
    ...lines,
  ].join('\n');
}

type ValidateToolInput = (
  tool: { inputSchema?: unknown },
  args: unknown,
  toolName: string,
) => Promise<unknown>;

const installed = new WeakSet<McpServer>();

/**
 * Wraps the SDK's tool input validation so failures produce an actionable message. Valid calls
 * are untouched: the SDK's own validator still runs and parses them.
 */
export function installFriendlyInputValidation(mcpServer: McpServer): void {
  if (installed.has(mcpServer)) return;
  // `validateToolInput` is private in the SDK's typings but a normal method at runtime.
  const target = mcpServer as unknown as { validateToolInput?: ValidateToolInput };
  const original = target.validateToolInput;
  if (typeof original !== 'function') return;
  installed.add(mcpServer);

  target.validateToolInput = async function (tool, args, toolName) {
    try {
      return await original.call(this, tool, args, toolName);
    } catch (error) {
      const schema = tool.inputSchema as AnySchema | undefined;
      if (
        !(error instanceof McpError) ||
        error.code !== ErrorCode.InvalidParams ||
        !schema ||
        typeof (schema as { safeParse?: unknown }).safeParse !== 'function'
      ) {
        throw error;
      }
      let problems: InputProblem[];
      try {
        problems = analyzeInput(schema, args ?? {});
      } catch {
        throw error; // never make things worse than the SDK's own message
      }
      if (problems.length === 0) throw error;
      throw new McpError(ErrorCode.InvalidParams, formatInputProblems(toolName, problems));
    }
  };
}
