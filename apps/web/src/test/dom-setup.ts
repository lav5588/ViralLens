import { JSDOM } from 'jsdom';
import type { AppRouterInstance } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import { PathnameContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime';
import * as React from 'react';

let initialized = false;

export function ensureDomEnvironment(): void {
  if (initialized) {
    return;
  }

  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'http://localhost:3000/',
  });

  const win = dom.window;
  Object.assign(globalThis, {
    window: win,
    self: win,
    document: win.document,
    HTMLElement: win.HTMLElement,
    HTMLInputElement: win.HTMLInputElement,
    HTMLFormElement: win.HTMLFormElement,
    HTMLButtonElement: win.HTMLButtonElement,
    Event: win.Event,
    KeyboardEvent: win.KeyboardEvent,
    MouseEvent: win.MouseEvent,
    Node: win.Node,
    MutationObserver: win.MutationObserver,
    getComputedStyle: win.getComputedStyle.bind(win),
    IS_REACT_ACT_ENVIRONMENT: true,
  });

  if (!globalThis.navigator) {
    Object.defineProperty(globalThis, 'navigator', {
      value: win.navigator,
      configurable: true,
    });
  }

  initialized = true;
}

ensureDomEnvironment();

export interface RecordedNavigation {
  pushed: string[];
  replaced: string[];
}

export function createMockRouter(recorded: RecordedNavigation): AppRouterInstance {
  return {
    back: () => {},
    forward: () => {},
    refresh: () => {},
    prefetch: () => {},
    push: (href: string) => {
      recorded.pushed.push(href);
    },
    replace: (href: string) => {
      recorded.replaced.push(href);
    },
    bfcacheId: 'test-bfcache-id',
  } as AppRouterInstance;
}

export function TestRouterProvider({
  children,
  pathname = '/',
  recorded = { pushed: [], replaced: [] },
}: {
  children: React.ReactNode;
  pathname?: string;
  recorded?: RecordedNavigation;
}) {
  const router = React.useMemo(() => createMockRouter(recorded), [recorded]);
  return React.createElement(
    AppRouterContext.Provider,
    { value: router },
    React.createElement(PathnameContext.Provider, { value: pathname }, children),
  );
}
