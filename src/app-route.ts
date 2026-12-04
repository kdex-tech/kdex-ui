import { appMeta } from './app-meta';

type AppRoute = { appId: string, appPath: string, viewport: string, hash?: string };

class AppRouter {
  private currentActiveRoute: AppRoute | undefined;

  constructor() {
    window.addEventListener('popstate', () => this._navigateToAppRoutePath());
    this._wrapHistoryMethods();
    document.addEventListener("click", this._handleGlobalClick.bind(this));
    this._navigateToAppRoutePath();
  }

  _handleGlobalClick(event: MouseEvent): void {
    const link = event.composedPath().find((el): el is HTMLAnchorElement =>
      el instanceof HTMLElement && el.tagName === 'A'
    );

    if (link && link.href.startsWith(window.location.origin + this.basepath() + appMeta.pathSeparator)) {
      const url = new URL(link.href);
      // also make sure link.href path is not one of the host's endpoints
      // (templated ones, e.g. /-/translation/{l10n}, match by prefix)
      if (appMeta.isCollectiveEndpoint(url.pathname)) {
        return
      }

      // If it's the exact same page but with a different hash, let's just let the browser handle it
      // or handle it via hashchange to avoid unnecessary re-mounts
      if (url.pathname === window.location.pathname && url.search === window.location.search && url.hash !== window.location.hash) {
        // We still prevent default to handle it manually or just let it go for standard hash scrolling
        // If we want the router to stay in control:
        event.preventDefault();
        window.history.pushState({}, '', url.pathname + url.search + url.hash);
        this.scrollToHash();
        return;
      }

      event.preventDefault();
      window.history.pushState({}, '', url.pathname + url.search + url.hash);
    }
  }

  _navigateToAppRoutePath(): void {
    const currentAppRoute = this.currentAppRoute();
    if (!currentAppRoute) {
      this.currentActiveRoute = undefined;
      return
    }

    // Guard: If it's the exact same app and path, we just scroll to the hash and stop.
    // Re-mounting components for a simple scroll jump is expensive and breaks scroll animations.
    if (this.currentActiveRoute?.viewport === currentAppRoute.viewport &&
      this.currentActiveRoute?.appId === currentAppRoute.appId &&
      this.currentActiveRoute?.appPath === currentAppRoute.appPath) {

      this.currentActiveRoute = currentAppRoute;
      this.scrollToHash();
      return;
    }

    // Cleanup previous occupant
    if (this.currentActiveRoute &&
      this.currentActiveRoute.appId !== currentAppRoute?.appId) {

      const activeEl = document.querySelector(`[data-content-id="${this.currentActiveRoute.appId}"]`);
      if (activeEl) {
        activeEl.removeAttribute('active-route');
        activeEl.removeAttribute('app-path');

        if ('appPath' in activeEl) activeEl.appPath = '';
        if ('active' in activeEl) activeEl.active = false;

        activeEl.dispatchEvent(new CustomEvent('app-route-deactivated', {
          bubbles: true,
          composed: true
        }));
      }
    }

    if (!currentAppRoute) {
      this.currentActiveRoute = undefined;
      return
    }

    const viewport = document.querySelector(`[data-viewport="${currentAppRoute.viewport}"]`);
    if (!viewport) return;

    let targetEl = viewport.querySelector(`[data-content-id="${currentAppRoute.appId}"]`);

    if (!targetEl) {
      let pendingEl = document.querySelector(`template[id="content-${currentAppRoute.appId}"]`) as HTMLTemplateElement;

      // 3. THE FALLBACK: If the requested app is missing, find the 404 template
      if (!pendingEl) {
        console.warn(`App Router: ID "${currentAppRoute.appId}" not found. Falling back to 404.`);
        pendingEl = document.querySelector(`template[id="content-404"]`) as HTMLTemplateElement;
      }

      if (pendingEl) {
        viewport.innerHTML = '';
        const clone = pendingEl.content.cloneNode(true);
        targetEl = (clone as DocumentFragment).firstElementChild as HTMLElement;
        viewport.appendChild(clone);
      }
    }

    if (targetEl) {
      targetEl.setAttribute('active-route', '');
      targetEl.setAttribute('app-path', currentAppRoute.appPath);

      if ('appPath' in targetEl) targetEl.appPath = currentAppRoute.appPath;
      if ('active' in targetEl) targetEl.active = true;

      targetEl.dispatchEvent(new CustomEvent('app-route-change', {
        detail: { path: currentAppRoute.appPath },
        bubbles: true,
        composed: true
      }));
    }

    this.currentActiveRoute = currentAppRoute;
    this.scrollToHash();
  }

  /**
     * Overrides native history methods so they trigger our router.
     */
  private _wrapHistoryMethods(): void {
    const registry = this;
    const originalPush = window.history.pushState;
    const originalReplace = window.history.replaceState;

    window.history.pushState = function (...args) {
      originalPush.apply(window.history, args); // Explicit context
      registry._navigateToAppRoutePath();
    };

    window.history.replaceState = function (...args) {
      originalReplace.apply(window.history, args);
      registry._navigateToAppRoutePath();
    };
  }

  public scrollToHash(): void {
    const hash = window.location.hash;
    if (!hash) return;

    // We use a small timeout to ensure the DOM has actually updated if requested by a proxy/component
    setTimeout(() => {
      const id = hash.substring(1);
      let element = document.getElementById(id) || document.getElementsByName(id)[0];

      // If not found in light DOM, search inside shadow roots of active components
      if (!element) {
        const activeComponents = document.querySelectorAll('[active-route]');
        for (const comp of activeComponents) {
          if (comp.shadowRoot) {
            element = comp.shadowRoot.getElementById(id) || comp.shadowRoot.querySelector(`[name="${id}"]`) as HTMLElement;
            if (element) break;
          }
        }
      }

      if (element) {
        element.scrollIntoView();
      }
    }, 0);
  }

  basepath(): string {
    if (window.location.pathname.includes(appMeta.pathSeparator)) {
      return window.location.pathname.split(appMeta.pathSeparator, 2)[0];
    }
    if (window.location.pathname.endsWith('/')) {
      return window.location.pathname.slice(0, -1);
    }
    return window.location.pathname;
  }

  currentAppRoute(): AppRoute | undefined {
    if (window.location.pathname.includes(appMeta.pathSeparator)) {
      const routePath = window.location.pathname.split(appMeta.pathSeparator, 2)[1];

      const parts = routePath.split('/');
      const viewport = parts.shift() || 'main';
      const appId = parts.shift() || '';
      const appPath = '/' + parts.join('/');
      const hash = window.location.hash;
      return { appId, appPath, viewport, hash };
    }
  }

  navigate(appRoute: AppRoute): void {
    if (!appRoute.appPath.startsWith('/')) {
      appRoute.appPath = '/' + appRoute.appPath;
    }
    const url = this.basepath() + appMeta.pathSeparator + appRoute.viewport + '/' + appRoute.appId + appRoute.appPath + (appRoute.hash || '');
    window.history.pushState({}, '', url);
  }

  /**
   * Dynamically registers or updates an app template.
   * If the app is currently active, it triggers a re-mount.
   */
  registerApp(appId: string, templateHtml: string): void {
    // 1. Create or Update the Template in the "Library"
    let template = document.querySelector(`template[id="content-${appId}"]`) as HTMLTemplateElement;

    if (!template) {
      template = document.createElement('template');
      template.id = `content-${appId}`;
      document.body.appendChild(template);
    }

    template.innerHTML = templateHtml;

    // 2. Hot-Swap: If this app is currently active, force a re-mount.
    if (this.currentActiveRoute?.appId === appId) {
      console.log(`App Router: Hot-swapping active app "${appId}"`);
      
      // Remove the existing element to force a re-mount in _navigateToAppRoutePath
      const viewport = document.querySelector(`[data-viewport="${this.currentActiveRoute.viewport}"]`);
      const existingEl = viewport?.querySelector(`[data-content-id="${appId}"]`);
      if (existingEl) {
        existingEl.remove();
      }

      // Clearing the tracker forces the guard to allow the re-mount
      this.currentActiveRoute = undefined;
      this._navigateToAppRoutePath();
    }
  }
}

const appRouter = new AppRouter();

// 1. Define what a "Constructor" looks like in TS
type Constructor<T = {}> = new (...args: any[]) => T;

/**
 * AppBridge Mixin
 * 
 * Example for Vanilla:
 * ```
 * import { AppBridge } from '@kdex-tech/ui';
 * 
 * class MyVanillaApp extends AppBridge(HTMLElement) {
 *   onRouteActivated(path) {
 *     this.innerHTML = `<h1>Welcome to ${path}</h1>`;
 *   }
 * }
 * customElements.define('vanilla-app', MyVanillaApp);
 * ```
 * 
 * Example for Lit:
 * ```
 * import { AppBridge } from '@kdex-tech/ui';
 * import { LitElement, html } from 'lit';
 * 
 * class MyLitApp extends AppBridge(LitElement) {
 *   render() {
 *     return this.active
 *       ? html`<div>Current Path: ${this.appPath}</div>`
 *       : html`<div>Sleeping...</div>`;
 *   }
 * }
 * customElements.define('lit-app', MyLitApp);
 * ```
 * 
 * @param {Constructor} BaseClass - The class to extend (HTMLElement, LitElement, etc.)
 */
const AppBridge = <T extends Constructor<HTMLElement>>(BaseClass: T) => {
  return class extends BaseClass {
    // 1. Internal state
    _active = true;
    _appPath = '';

    // 2. Define Properties (Standard getters/setters)
    get active() { return this._active; }
    set active(value: any) {
      const old = this._active;
      this._active = !!value;
      if (old !== this._active) {
        if (this._active) {
          const result = this.onRouteActivated?.(this._appPath);
          // @ts-ignore
          if (result instanceof Promise) {
            result.then(() => appRouter.scrollToHash());
          } else {
            appRouter.scrollToHash();
          }
        } else {
          this.onRouteDeactivated?.();
        }
        // @ts-ignore - Support for Lit re-renders
        if (typeof (this as any).requestUpdate === 'function') (this as any).requestUpdate('active', old);
      }
    }

    get appPath() { return this._appPath; }
    set appPath(value: string) {
      const old = this._appPath;
      this._appPath = value;
      if (old !== this._appPath) {
        if (this.active) {
          const result = this.onRouteActivated?.(this._appPath);
          // @ts-ignore
          if (result instanceof Promise) {
            result.then(() => appRouter.scrollToHash());
          } else {
            appRouter.scrollToHash();
          }
        }
        // @ts-ignore
        if (typeof (this as any).requestUpdate === 'function') (this as any).requestUpdate('appPath', old);
      }
    }

    attributeChangedCallback(name: string, old: string | null, value: string | null) {
      if (name === 'active-route') this.active = value !== null;
      if (name === 'app-path') this.appPath = value || '';
      // @ts-ignore
      super.attributeChangedCallback?.(name, old, value);
    }

    connectedCallback() {
      // 1. Always call super in a Web Component
      // @ts-ignore
      super.connectedCallback?.();

      // 2. Self-Initialize: Render immediately based on current properties
      // Even if the router hasn't "poked" us yet, we render our initial state.
      if (typeof (this as any).onRouteActivated === 'function') {
        (this as any).onRouteActivated(this.appPath || '/');
      }
    }

    scrollToHash(): void {
      appRouter.scrollToHash();
    }

    navigate(pathOrHash: string, hash: string = '', viewport: string = this.parentElement?.getAttribute('data-viewport') || "error"): void {
      if (pathOrHash.startsWith('#')) {
        window.history.pushState({}, '', window.location.pathname + window.location.search + pathOrHash);
        return;
      }
      appRouter.navigate({ appId: this.getAttribute('data-content-id') || "error", appPath: pathOrHash, viewport, hash });
    }

    static get observedAttributes() {
      // @ts-ignore - Access static member of base class if it exists
      const baseAttrs = (BaseClass as any).observedAttributes || [];
      return [...baseAttrs, 'active-route', 'app-path'];
    }

    // Optional: Declare the hooks so TS knows they might exist
    onRouteActivated?(path: string): void;
    onRouteDeactivated?(): void;
  };
};

const navigate = appRouter.navigate.bind(appRouter)

export {
  AppBridge,
  AppRoute,
  AppRouter,
  appRouter,
  navigate,
};
