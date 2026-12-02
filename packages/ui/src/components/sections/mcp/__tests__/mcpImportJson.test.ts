import { describe, expect, test } from 'bun:test';

import { formatMcpJsonText, hasProjectBlockedCredentials, mcpJsonTextOf, parseMcpJson } from '../mcpImportJson';

describe('MCP JSON import preview', () => {
  test('reads mcpServers, servers and a bare map', () => {
    const base = { command: 'node', args: ['server.mjs'] };
    expect(parseMcpJson(JSON.stringify({ mcpServers: { one: base } }))[0]?.name).toBe('one');
    expect(parseMcpJson(JSON.stringify({ servers: { two: base } }))[0]?.name).toBe('two');
    expect(parseMcpJson(JSON.stringify({ three: base }))[0]?.name).toBe('three');
  });

  test('reads one server object and normalizes OpenCode fields', () => {
    const single = parseMcpJson(JSON.stringify({ name: 'solo', command: 'uvx', args: ['thing'] }));
    expect(single).toMatchObject([{ name: 'solo', transport: 'stdio', config: { command: 'uvx', args: ['thing'] } }]);
    expect(single[0]?.config.name).toBeUndefined();

    const opencode = parseMcpJson(JSON.stringify({
      mcp: { oc: { type: 'local', command: ['node', 'server.mjs'], environment: { KEY: '!secret' } } },
    }));
    expect(opencode[0]?.config.command).toBe('node');
    expect(opencode[0]?.config.args).toEqual(['server.mjs']);
    expect(opencode[0]?.config.type).toBeUndefined();
    expect(opencode[0]?.risk).toContain('value-commands');
  });

  test('reads a bare map whose entry is named mcp', () => {
    const parsed = parseMcpJson(JSON.stringify({
      mcp: { command: 'npx', args: ['-y', 'foo'] },
      docs: { url: 'https://docs.example/mcp' },
    }));
    expect(parsed.map((candidate) => candidate.name)).toEqual(['mcp', 'docs']);
  });

  test('keeps a legacy SSE type so the host can report it', () => {
    const [candidate] = parseMcpJson(JSON.stringify({
      mcpServers: { legacy: { type: 'sse', url: 'https://example.com/sse' } },
    }));
    expect(candidate?.config.type).toBe('sse');
  });

  test('marks an object without a name as needing one', () => {
    const [candidate] = parseMcpJson(JSON.stringify({ command: 'uvx', args: ['tool'] }));
    expect(candidate?.name).toBe('');
    expect(candidate?.needsName).toBe(true);
    expect(candidate?.config).toEqual({ command: 'uvx', args: ['tool'] });
  });

  test('flags hardcoded credentials and plain HTTP, but not environment references', () => {
    const candidate = parseMcpJson(JSON.stringify({
      mcpServers: { web: { url: 'http://example.com/mcp', headers: { Authorization: 'Bearer x' } } },
    }))[0];
    expect(candidate?.transport).toBe('http');
    expect(candidate?.risk).toContain('credentials');
    expect(candidate?.risk).toContain('plain-http');

    const referenced = parseMcpJson(JSON.stringify({
      mcpServers: {
        web: { url: 'https://example.com/mcp', headers: { Authorization: 'Bearer ${DOCS_TOKEN}' } },
      },
    }))[0];
    expect(referenced?.risk).not.toContain('credentials');

    const extended = parseMcpJson(JSON.stringify({
      mcpServers: {
        web: { url: 'https://example.com/mcp', headers: { Authorization: 'Bearer ${PREFIX}real_secret' } },
      },
    }))[0];
    expect(extended?.risk).toContain('credentials');

    expect(() => parseMcpJson('{')).toThrow();
    expect(() => parseMcpJson('[]')).toThrow();
    expect(() => parseMcpJson('{}')).toThrow();
  });

  test('blocks project credentials in oauth and in plain header values', () => {
    expect(hasProjectBlockedCredentials({ oauth: { clientSecret: 'abc' } })).toBe(true);
    expect(hasProjectBlockedCredentials({ oauth: { clientSecret: '${SECRET}' } })).toBe(false);
    expect(hasProjectBlockedCredentials({ headers: { 'X-Auth': 'Bearer $123' } })).toBe(true);
    expect(hasProjectBlockedCredentials({ headers: { Authorization: 'Bearer ${TOKEN}' } })).toBe(false);
    expect(hasProjectBlockedCredentials({ env: { API_KEY: '$$secret' } })).toBe(true);
    expect(hasProjectBlockedCredentials({ env: { API_KEY: '${sk-live-123}' } })).toBe(true);
    expect(hasProjectBlockedCredentials({ auth: {} })).toBe(true);
    expect(hasProjectBlockedCredentials({ env: { TOKEN: '${TOKEN}' } })).toBe(false);
  });

  test('keeps an override-only entry for the editor', () => {
    const [candidate] = parseMcpJson(JSON.stringify({ mcpServers: { docs: { env: { TOKEN: 'p' } } } }));
    expect(candidate?.config).toEqual({ env: { TOKEN: 'p' } });
    expect(candidate?.transport).toBe('stdio');
  });
});

describe('MCP JSON text', () => {
  test('wraps entries in mcpServers or writes one bare config', () => {
    const entries = [
      { name: 'alpha', config: { command: 'npx', args: ['-y', 'alpha'] } },
      { name: 'beta', config: { url: 'https://beta.example/mcp' } },
    ];
    expect(JSON.parse(mcpJsonTextOf(entries, true))).toEqual({ mcpServers: Object.fromEntries(entries.map((entry) => [entry.name, entry.config])) });
    expect(JSON.parse(mcpJsonTextOf([entries[0]], false))).toEqual(entries[0].config);
    expect(JSON.parse(mcpJsonTextOf([], false))).toEqual({});
  });

  test('formats valid JSON and rejects invalid JSON', () => {
    expect(formatMcpJsonText('{"a":1}')).toBe('{\n  "a": 1\n}');
    expect(() => formatMcpJsonText('{')).toThrow();
  });
});
