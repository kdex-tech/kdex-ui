class AppMeta {
  public readonly checkEndpoint: string;
  public readonly collectiveEndpoints: Array<string>;
  public readonly loginEndpoint: string;
  public readonly logoutEndpoint: string;
  public readonly navigationEndpoint: string;
  public readonly pathSeparator: string;
  public readonly schemaEndpoint: string;
  public readonly stateEndpoint: string;
  public readonly translationEndpoint: string;

  constructor() {
    const kdexUIMeta = document.querySelector('html head meta[name="kdex-ui"]');

    if (!kdexUIMeta) {
      throw new Error('kdex-ui meta tag not found');
    }

    // Each endpoint reads the attribute a current host emits first, then the
    // legacy name (older hosts), then the path the host serves by default.
    // Some host values are templates, e.g. "/-/translation/{l10n}".
    const attr = (...names: string[]): string | undefined => {
      for (const name of names) {
        const value = kdexUIMeta.getAttribute(name);
        if (value) {
          return value;
        }
      }
      return undefined;
    };

    this.checkEndpoint = attr('data-path-check', 'data-check-endpoint') || '/-/check';
    this.loginEndpoint = attr('data-path-login', 'data-login-endpoint') || '/-/login';
    this.logoutEndpoint = attr('data-path-logout', 'data-logout-endpoint') || '/-/logout';
    this.navigationEndpoint = attr('data-navigation-endpoint') || '/-/navigation';
    this.pathSeparator = attr('data-path-separator') || '/-/';
    // The host serves its OpenAPI document at /-/openapi; it has no /-/schema.
    this.schemaEndpoint = attr('data-openapi-endpoint', 'data-schema-endpoint') || '/-/openapi';
    this.stateEndpoint = attr('data-path-state', 'data-state-endpoint') || '/-/state';
    this.translationEndpoint = attr('data-path-translations', 'data-translation-endpoint') || '/-/translation';

    this.collectiveEndpoints = [
      this.checkEndpoint,
      this.loginEndpoint,
      this.logoutEndpoint,
      this.navigationEndpoint,
      this.schemaEndpoint,
      this.stateEndpoint,
      this.translationEndpoint
    ]
  }

  /**
   * True when `pathname` is one of the host's own endpoints, which the router
   * must leave to the browser. A templated endpoint such as
   * "/-/translation/{l10n}" matches any path that starts with its static
   * prefix ("/-/translation/"); a plain endpoint matches exactly.
   */
  isCollectiveEndpoint(pathname: string): boolean {
    return this.collectiveEndpoints.some((endpoint) => {
      const brace = endpoint.indexOf('{');
      return brace < 0 ? pathname === endpoint : pathname.startsWith(endpoint.slice(0, brace));
    });
  }

  /**
   * Asks the host which of the given entitlement strings the caller holds.
   * Each check is `<resource>:<resourceName>:<verb>` or the contextual
   * `<ctxRes>:<ctxName>@<resource>:<resourceName>:<verb>`. Strings the host
   * cannot evaluate come back in `unsupported` and are never `allowed`.
   * Throws a CheckError carrying the HTTP status on a non-2xx response.
   */
  async check(...checks: string[]): Promise<CheckResult> {
    const response = await fetch(
      this.checkEndpoint,
      {
        body: JSON.stringify({ checks }),
        credentials: "same-origin",
        headers: { 'Content-Type': 'application/json' },
        method: 'POST',
      }
    );
    if (!response.ok) {
      throw new CheckError(response.status, `check failed: HTTP ${response.status} ${response.statusText}`.trim());
    }
    let body: { passed?: string[]; unsupported?: string[] };
    try {
      body = await response.json();
    } catch {
      // A proxy or captive portal can answer 2xx with HTML; keep the CheckError contract.
      throw new CheckError(response.status, 'check failed: invalid response body');
    }
    const passed = body.passed ?? [];
    const unsupported = body.unsupported ?? [];
    const passedSet = new Set(passed);
    return {
      passed,
      unsupported,
      allowed: (check: string) => passedSet.has(check),
    };
  }

  async userState(): Promise<UserState | undefined> {
    const response = await fetch(
      this.stateEndpoint,
      {
        credentials: "same-origin",
        method: 'GET',
      }
    );
    if (response.status === 401) {
      return;
    }
    return await response.json();
  }
}

// OIDC SCOPE
type UserState = {                 // OIDC SCOPE
  // Registered claims
  at_hash?: string;                // openid
  aud?: string;                    // openid
  exp?: string;                    // openid
  iat?: string;                    // openid
  iss?: string;                    // openid
  sub: string;                     // openid

  // Public claims
  email: string;                   // email
  email_verified?: boolean;        // email

  birthdate?: string;              // profile (ISO 8601)
  family_name?: string;            // profile
  gender?: string;                 // profile
  given_name?: string;             // profile
  locale?: string;                 // profile
  middle_name?: string;            // profile
  name?: string;                   // profile
  nickname?: string;               // profile
  picture?: string;                // profile (URL)
  preferred_username?: string;     // profile
  profile?: string;                // profile
  updated_at?: number;             // profile
  website?: string;                // profile (URL)
  zoneinfo?: string;               // profile

  address?: {
    country?: string;
    formatted?: string;
    locality?: string;
    postal_code?: string;
    region?: string;
    street_address?: string;
  };                               // address

  phone_number?: string;           // phone
  phone_number_verified?: boolean; // phone

  // Host-resolved grants (not token claims). /-/state reports the host's
  // live-resolved grants. They are absent when the credential lacks the
  // `entitlements` / `roles` scope, and empty when a live lookup failed.
  // Use AppMeta.check() (/-/check) for grant decisions.
  entitlements?: Array<string>;     // host grants
  roles?: Array<string>;            // host grants
} & Record<string, any>;

/** The result of AppMeta.check(): the host's response plus a lookup. */
type CheckResult = {
  /** Checks the caller holds a grant for. */
  passed: string[];
  /** Checks the host could not evaluate (malformed, over a limit, ...). */
  unsupported: string[];
  /** True when `check` is in `passed`. */
  allowed(check: string): boolean;
};

/** Thrown by AppMeta.check() on a non-2xx response; `status` is the HTTP status. */
class CheckError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
    this.name = 'CheckError';
  }
}

const appMeta = new AppMeta();
const check = appMeta.check.bind(appMeta);
const userState = appMeta.userState.bind(appMeta);

export {
  AppMeta,
  CheckError,
  CheckResult,
  UserState,
  appMeta,
  check,
  userState,
};
