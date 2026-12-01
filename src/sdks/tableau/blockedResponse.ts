const TICKET_PATTERN = /\b\d{15,}\b/;
const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const HTML_START_PATTERN = /^\s*<(?:!doctype\s+html|html|head|body|meta|title)\b/i;

export class BlockedResponseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BlockedResponseError';
  }
}

function toText(data: unknown, maxBytes = 8192): string {
  if (typeof data === 'string') {
    return data.slice(0, maxBytes);
  }
  if (data instanceof ArrayBuffer) {
    return Buffer.from(data).subarray(0, maxBytes).toString('utf8');
  }
  if (ArrayBuffer.isView(data)) {
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength)
      .subarray(0, maxBytes)
      .toString('utf8');
  }
  return '';
}

export function looksLikeHtml(data: unknown): boolean {
  return HTML_START_PATTERN.test(toText(data, 512));
}

export function isPng(data: unknown): boolean {
  const bytes = typeof data === 'string' ? undefined : toBytes(data);
  return (
    !!bytes &&
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  );
}

function toBytes(data: unknown): Uint8Array | undefined {
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  return undefined;
}

export function getBlockedResponseMessage(data: unknown): string {
  const text = toText(data);
  const ticket = text.match(TICKET_PATTERN)?.[0];
  const email = text.match(EMAIL_PATTERN)?.[0];
  const details = [
    ticket ? `Support reference number: ${ticket}.` : undefined,
    email ? `Support contact shown on the page: ${email}.` : undefined,
  ]
    .filter(Boolean)
    .join(' ');

  return [
    'System failure: the request to Tableau could not be completed.',
    'The server returned an HTML page instead of the expected data, which usually means a firewall or security gateway between this connector and Tableau blocked or replaced the response.',
    'Do not retry the same request and do not make up an answer. Tell the user that the request could not be completed because of a system failure, and include the support details below if present.',
    details,
  ]
    .filter(Boolean)
    .join(' ');
}

export function assertNotHtmlResponse(response: {
  headers?: Record<string, unknown>;
  data?: unknown;
}): void {
  const headers = response.headers ?? {};
  const contentType = String(headers['content-type'] ?? headers['Content-Type'] ?? '');
  if (/text\/html/i.test(contentType) || looksLikeHtml(response.data)) {
    throw new BlockedResponseError(getBlockedResponseMessage(response.data));
  }
}

export function assertPngBytes(data: unknown): void {
  if (!isPng(data)) {
    throw new BlockedResponseError(
      looksLikeHtml(data)
        ? getBlockedResponseMessage(data)
        : 'System failure: the image could not be retrieved because the server did not return a valid PNG image. Tell the user the request could not be completed.',
    );
  }
}
