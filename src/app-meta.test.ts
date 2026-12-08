import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppMeta, CheckError, appMeta, check, userState } from './app-meta';

// The attributes a current kdex host emits (kdex-host-manager
// internal/host/types.go kdexUIMetaTemplate).
const HOST_ATTRS: Record<string, string> = {
  'data-navigation-endpoint': '/-/navigation/{name}/{l10n}/{basePathMinusLeadingSlash...}',
  'data-openapi-endpoint': '/-/openapi',
  'data-path-check': '/-/check',
  'data-path-login': '/-/login',
  'data-path-logout': '/-/logout',
  'data-path-separator': '/-/',
  'data-path-state': '/-/state',
  'data-path-translations': '/-/translation/{l10n}',
};

let restore: (() => void) | undefined;

// Replaces the kdex-ui meta tag for one test; afterEach restores the original
// (vitest.setup.ts installs one carrying the legacy attribute names).
function withMeta(attrs: Record<string, string>): void {
  const original = document.querySelector('html head meta[name="kdex-ui"]')!;
  const meta = document.createElement('meta');
  meta.name = 'kdex-ui';
  for (const [k, v] of Object.entries(attrs)) {
    meta.setAttribute(k, v);
  }
  original.replaceWith(meta);
  restore = () => meta.replaceWith(original);
}

afterEach(() => {
  restore?.();
  restore = undefined;
});

function jsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: `status ${status}`,
    json: () => Promise.resolve(body),
  } as Response;
}

describe('AppMeta', () => {
  it('reads the legacy attribute names (older hosts)', () => {
    expect(appMeta.checkEndpoint).toBe('/-/check');
    expect(appMeta.loginEndpoint).toBe('/-/login');
    expect(appMeta.logoutEndpoint).toBe('/-/logout');
    expect(appMeta.navigationEndpoint).toBe('/-/navigation');
    expect(appMeta.pathSeparator).toBe('/-/');
    expect(appMeta.schemaEndpoint).toBe('/-/schema');
    expect(appMeta.stateEndpoint).toBe('/-/state');
    expect(appMeta.translationEndpoint).toBe('/-/translation');
  });

  it('reads the data-path-* names a current host emits', () => {
    withMeta({
      'data-navigation-endpoint': '/x/navigation',
      'data-openapi-endpoint': '/x/openapi',
      'data-path-check': '/x/check',
      'data-path-login': '/x/login',
      'data-path-logout': '/x/logout',
      'data-path-separator': '/x/',
      'data-path-state': '/x/state',
      'data-path-translations': '/x/translation/{l10n}',
    });
    const m = new AppMeta();
    expect(m.checkEndpoint).toBe('/x/check');
    expect(m.loginEndpoint).toBe('/x/login');
    expect(m.logoutEndpoint).toBe('/x/logout');
    expect(m.navigationEndpoint).toBe('/x/navigation');
    expect(m.pathSeparator).toBe('/x/');
    expect(m.schemaEndpoint).toBe('/x/openapi');
    expect(m.stateEndpoint).toBe('/x/state');
    expect(m.translationEndpoint).toBe('/x/translation/{l10n}');
  });

  it('prefers the host-emitted name over the legacy name', () => {
    withMeta({
      'data-check-endpoint': '/old/check',
      'data-path-check': '/new/check',
      'data-login-endpoint': '/old/login',
      'data-path-login': '/new/login',
      'data-logout-endpoint': '/old/logout',
      'data-path-logout': '/new/logout',
      'data-schema-endpoint': '/old/schema',
      'data-openapi-endpoint': '/new/openapi',
      'data-state-endpoint': '/old/state',
      'data-path-state': '/new/state',
      'data-translation-endpoint': '/old/translation',
      'data-path-translations': '/new/translation/{l10n}',
    });
    const m = new AppMeta();
    expect(m.checkEndpoint).toBe('/new/check');
    expect(m.loginEndpoint).toBe('/new/login');
    expect(m.logoutEndpoint).toBe('/new/logout');
    expect(m.schemaEndpoint).toBe('/new/openapi');
    expect(m.stateEndpoint).toBe('/new/state');
    expect(m.translationEndpoint).toBe('/new/translation/{l10n}');
  });

  it('matches the meta tag a current host emits', () => {
    withMeta(HOST_ATTRS);
    const m = new AppMeta();
    expect(m.checkEndpoint).toBe('/-/check');
    expect(m.schemaEndpoint).toBe('/-/openapi');
    expect(m.translationEndpoint).toBe('/-/translation/{l10n}');
    expect(m.collectiveEndpoints).toContain('/-/check');
  });

  it('matches templated endpoints by the prefix before the first {', () => {
    withMeta(HOST_ATTRS);
    const m = new AppMeta();
    expect(m.isCollectiveEndpoint('/-/translation/en')).toBe(true);
    expect(m.isCollectiveEndpoint('/-/navigation/main/en/docs')).toBe(true);
    expect(m.isCollectiveEndpoint('/-/check')).toBe(true);
    expect(m.isCollectiveEndpoint('/-/login')).toBe(true);
    // A plain endpoint still matches exactly, not as a prefix.
    expect(m.isCollectiveEndpoint('/-/checkout')).toBe(false);
    expect(m.isCollectiveEndpoint('/-/login/extra')).toBe(false);
    expect(m.isCollectiveEndpoint('/-/main/app-1/translation/en')).toBe(false);
  });

  it('matches bare (untemplated) endpoints exactly', () => {
    withMeta({});
    const m = new AppMeta();
    expect(m.isCollectiveEndpoint('/-/translation')).toBe(true);
    expect(m.isCollectiveEndpoint('/-/translation/en')).toBe(false);
  });

  it('falls back to paths the host serves when no attribute is set', () => {
    withMeta({});
    const m = new AppMeta();
    expect(m.checkEndpoint).toBe('/-/check');
    expect(m.loginEndpoint).toBe('/-/login');
    expect(m.logoutEndpoint).toBe('/-/logout');
    expect(m.navigationEndpoint).toBe('/-/navigation');
    expect(m.pathSeparator).toBe('/-/');
    expect(m.schemaEndpoint).toBe('/-/openapi');
    expect(m.stateEndpoint).toBe('/-/state');
    expect(m.translationEndpoint).toBe('/-/translation');
  });

  it('should have collectiveEndpoints', () => {
    expect(appMeta.collectiveEndpoints).toContain('/-/check');
    expect(appMeta.collectiveEndpoints).toContain('/-/login');
    expect(appMeta.collectiveEndpoints).toContain('/-/logout');
  });

  it('posts {checks} as JSON and returns the server shape', async () => {
    global.fetch = vi.fn().mockResolvedValue(jsonResponse(200, {
      passed: ['pages:home:read'],
      unsupported: ['opaque'],
    }));

    const result = await check('pages:home:read', 'pages:admin:read', 'opaque');

    expect(global.fetch).toHaveBeenCalledWith('/-/check', expect.objectContaining({
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ checks: ['pages:home:read', 'pages:admin:read', 'opaque'] }),
    }));
    expect(result.passed).toEqual(['pages:home:read']);
    expect(result.unsupported).toEqual(['opaque']);
    expect(result.allowed('pages:home:read')).toBe(true);
    expect(result.allowed('pages:admin:read')).toBe(false);
    expect(result.allowed('opaque')).toBe(false);
  });

  it('defaults passed and unsupported to [] when the server omits them', async () => {
    global.fetch = vi.fn().mockResolvedValue(jsonResponse(200, {}));

    const result = await check('pages:home:read');

    expect(result.passed).toEqual([]);
    expect(result.unsupported).toEqual([]);
    expect(result.allowed('pages:home:read')).toBe(false);
  });

  it.each([400, 401, 413, 500])('throws a CheckError carrying status %i on a non-2xx response', async (status) => {
    global.fetch = vi.fn().mockResolvedValue(jsonResponse(status, { error: 'nope' }));

    const err = await check('pages:home:read').catch((e) => e);

    expect(err).toBeInstanceOf(CheckError);
    expect(err).toBeInstanceOf(Error);
    expect(err.status).toBe(status);
    expect(err.message).toContain(String(status));
  });

  it('throws a CheckError when a 2xx response body is not JSON', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      statusText: 'OK',
      json: () => Promise.reject(new SyntaxError('Unexpected token < in JSON')),
    } as Response);

    const err = await check('pages:home:read').catch((e) => e);

    expect(err).toBeInstanceOf(CheckError);
    expect(err.status).toBe(200);
    expect(err.message).toContain('invalid response body');
  });

  it('should call fetch for userState method', async () => {
    const mockUser = { sub: 'user1', email: 'user@example.com', entitlements: [], roles: [] };
    global.fetch = vi.fn().mockResolvedValue({
      status: 200,
      json: () => Promise.resolve(mockUser)
    } as Response);

    const result = await userState();

    expect(global.fetch).toHaveBeenCalledWith('/-/state', expect.objectContaining({
      method: 'GET'
    }));
    expect(result).toEqual(mockUser);
  });

  it('should accept userState without entitlements or roles', async () => {
    // Since host-manager v0.36.0 the grants are absent when the credential
    // lacks the entitlements/roles scope.
    const mockUser = { sub: 'user1', email: 'user@example.com' };
    global.fetch = vi.fn().mockResolvedValue({
      status: 200,
      json: () => Promise.resolve(mockUser)
    } as Response);

    const result = await userState();

    expect(result).toEqual(mockUser);
    expect(result?.entitlements).toBeUndefined();
    expect(result?.roles).toBeUndefined();
  });

  it('should return undefined for userState when 401 Unauthorized', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      status: 401
    } as Response);

    const result = await userState();

    expect(result).toBeUndefined();
  });
});
