import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import extractorSource from '../../extension/content/extractor.js?raw';
import extractorsSource from '../../extension/lib/extractors.js?raw';
import imageCropSource from '../../extension/lib/imageCrop.js?raw';

type RuntimeMessageListener = (
  message: unknown,
  sender: { id?: string },
  sendResponse: (response: unknown) => void,
) => boolean | void;

interface MockChrome {
  runtime: {
    id: string;
    sendMessage: ReturnType<typeof vi.fn>;
    onMessage: {
      addListener: (listener: RuntimeMessageListener) => void;
    };
  };
}

function setMockChrome(mock: MockChrome | undefined): void {
  Object.defineProperty(globalThis, 'chrome', {
    configurable: true,
    writable: true,
    value: mock,
  });
}

describe('extension/content/extractor.js bulk capture loop verification', () => {
  const originalLocation = window.location;

  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = '';
    setMockChrome(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    setMockChrome(undefined);
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: originalLocation,
    });
  });

  it('rejects foreign sender IDs, deduplicates profiles, emits progress, and never leaks CDN URLs in bulk payload', async () => {
    const listeners: RuntimeMessageListener[] = [];
    const progressMessages: unknown[] = [];

    setMockChrome({
      runtime: {
        id: 'ext-contacts-tree-id',
        sendMessage: vi.fn((message: unknown) => {
          progressMessages.push(message);
          return Promise.resolve();
        }),
        onMessage: {
          addListener: (listener) => {
            listeners.push(listener);
          },
        },
      },
    });

    Object.defineProperty(window, 'location', {
      configurable: true,
      value: new URL('https://www.instagram.com/ariel.owner/following/'),
    });

    document.body.innerHTML = `
      <div role="dialog">
        <div role="listitem">
          <img src="https://scontent.cdninstagram.com/v/sofia.jpg" alt="Avatar" />
          <a href="/sofia.mendez/">sofia.mendez</a>
          <span dir="auto">Sofía Méndez</span>
        </div>
        <div role="listitem">
          <a href="/sofia.mendez/">sofia.mendez</a>
        </div>
      </div>
    `;

    // Reject network fetch so avatar extraction falls back to null without leaking CDN URL.
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('CORS blocked'));

    new Function(extractorsSource)();
    new Function(imageCropSource)();
    new Function(extractorSource)();

    expect(listeners).toHaveLength(1);
    const listener = listeners[0]!;

    // Foreign sender must be ignored.
    const foreignResp = vi.fn();
    listener({ type: 'CONTACTS_TREE_BULK_START', stepDelayMs: 100 }, { id: 'evil-ext' }, foreignResp);
    expect(foreignResp).not.toHaveBeenCalled();

    // Valid start.
    const startResp = vi.fn();
    listener({ type: 'CONTACTS_TREE_BULK_START', stepDelayMs: 100 }, { id: 'ext-contacts-tree-id' }, startResp);
    expect(startResp).toHaveBeenCalledWith(expect.objectContaining({ ok: true }));

    await vi.advanceTimersByTimeAsync(10);

    // Pause, then Stop, then get payload.
    const pauseResp = vi.fn();
    listener({ type: 'CONTACTS_TREE_BULK_PAUSE' }, { id: 'ext-contacts-tree-id' }, pauseResp);
    expect(pauseResp).toHaveBeenCalledWith(
      expect.objectContaining({
        ok: true,
        state: expect.objectContaining({ status: 'paused', capturedCount: 1 }),
      }),
    );

    const stopResp = vi.fn();
    listener({ type: 'CONTACTS_TREE_BULK_STOP' }, { id: 'ext-contacts-tree-id' }, stopResp);
    expect(stopResp).toHaveBeenCalledWith(
      expect.objectContaining({
        ok: true,
        state: expect.objectContaining({ status: 'stopped', capturedCount: 1 }),
      }),
    );

    const payloadResp = vi.fn();
    listener({ type: 'CONTACTS_TREE_BULK_GET_PAYLOAD' }, { id: 'ext-contacts-tree-id' }, payloadResp);
    expect(payloadResp).toHaveBeenCalledWith(
      expect.objectContaining({
        ok: true,
        payload: expect.objectContaining({
          type: 'CONTACTS_TREE_BULK_PROFILE_CAPTURE',
          platform: 'instagram',
          listKind: 'following',
          profiles: [
            expect.objectContaining({
              handle: 'sofia.mendez',
              displayName: 'Sofía Méndez',
              profileUrl: 'https://www.instagram.com/sofia.mendez/',
              photo: null,
            }),
          ],
        }),
      }),
    );

    const serialized = JSON.stringify(payloadResp.mock.calls[0]?.[0]);
    expect(serialized).not.toContain('cdninstagram.com');
    expect(progressMessages.length).toBeGreaterThan(0);
  });

  it('does not spawn duplicate concurrent scroll loops when paused and resumed within stepDelayMs', async () => {
    const listeners: RuntimeMessageListener[] = [];
    setMockChrome({
      runtime: {
        id: 'ext-contacts-tree-id',
        sendMessage: vi.fn(() => Promise.resolve()),
        onMessage: {
          addListener: (listener) => {
            listeners.push(listener);
          },
        },
      },
    });

    Object.defineProperty(window, 'location', {
      configurable: true,
      value: new URL('https://www.instagram.com/ariel.owner/following/'),
    });

    document.body.innerHTML = `
      <div role="dialog">
        <div role="listitem">
          <a href="/sofia.mendez/">sofia.mendez</a>
          <span dir="auto">Sofía Méndez</span>
        </div>
      </div>
    `;

    const dialog = document.querySelector('div[role="dialog"]') as HTMLDivElement;
    let scrollCalls = 0;
    let currentTop = 0;
    Object.defineProperty(dialog, 'scrollTop', {
      configurable: true,
      get: () => currentTop,
      set: (value: number) => {
        currentTop = value;
      },
    });
    Object.defineProperty(dialog, 'clientHeight', { configurable: true, value: 400 });
    Object.defineProperty(dialog, 'scrollHeight', { configurable: true, value: 4000 });
    dialog.scrollBy = vi.fn((options?: ScrollToOptions | number) => {
      scrollCalls += 1;
      const top = typeof options === 'object' && options ? options.top ?? 0 : 0;
      currentTop += top;
    }) as typeof dialog.scrollBy;

    new Function(extractorsSource)();
    new Function(imageCropSource)();
    new Function(extractorSource)();

    const listener = listeners[0]!;

    // Start with 500ms delay: loop #1 runs immediately (scrollCalls = 1) then sleeps 500ms.
    listener({ type: 'CONTACTS_TREE_BULK_START', stepDelayMs: 500 }, { id: 'ext-contacts-tree-id' }, vi.fn());
    await vi.advanceTimersByTimeAsync(50);
    expect(scrollCalls).toBe(1);

    // Pause and immediately Resume at t=50ms (before loop #1 wakes at t=500ms).
    listener({ type: 'CONTACTS_TREE_BULK_PAUSE' }, { id: 'ext-contacts-tree-id' }, vi.fn());
    listener({ type: 'CONTACTS_TREE_BULK_RESUME' }, { id: 'ext-contacts-tree-id' }, vi.fn());

    // Advance 600ms: only ONE active loop should be running (1 immediate scroll on resume + 1 after 500ms = 3 total, NOT 4).
    await vi.advanceTimersByTimeAsync(600);
    listener({ type: 'CONTACTS_TREE_BULK_STOP' }, { id: 'ext-contacts-tree-id' }, vi.fn());

    expect(scrollCalls).toBe(3);
  });

  it('reports detected listRoute in BULK_STATUS and harvests Instagram Seguidores modal on a profile URL', async () => {
    const listeners: RuntimeMessageListener[] = [];
    setMockChrome({
      runtime: {
        id: 'ext-contacts-tree-id',
        sendMessage: vi.fn(() => Promise.resolve()),
        onMessage: {
          addListener: (listener) => {
            listeners.push(listener);
          },
        },
      },
    });

    Object.defineProperty(window, 'location', {
      configurable: true,
      value: new URL('https://www.instagram.com/ariel.owner/'),
    });

    document.body.innerHTML = `
      <div role="dialog">
        <h1>Seguidores</h1>
        <div role="listitem">
          <img src="https://scontent.cdninstagram.com/v/sofia.jpg" alt="Avatar" />
          <a href="/sofia.mendez/">sofia.mendez</a>
          <span dir="auto">Sofía Méndez</span>
          <button>Siguiendo</button>
        </div>
      </div>
    `;

    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('CORS blocked'));

    new Function(extractorsSource)();
    new Function(imageCropSource)();
    new Function(extractorSource)();

    const listener = listeners[0]!;

    const statusResp = vi.fn();
    listener({ type: 'CONTACTS_TREE_BULK_STATUS' }, { id: 'ext-contacts-tree-id' }, statusResp);
    expect(statusResp).toHaveBeenCalledWith(
      expect.objectContaining({
        ok: true,
        listRoute: {
          platform: 'instagram',
          listKind: 'followers',
          listLabel: 'Seguidores',
          ownerHandle: 'ariel.owner',
          sourceUrl: 'https://www.instagram.com/ariel.owner/followers/',
        },
      }),
    );

    const startResp = vi.fn();
    listener(
      { type: 'CONTACTS_TREE_BULK_START', stepDelayMs: 100 },
      { id: 'ext-contacts-tree-id' },
      startResp,
    );
    expect(startResp).toHaveBeenCalledWith(
      expect.objectContaining({
        ok: true,
        state: expect.objectContaining({
          status: 'running',
          platform: 'instagram',
          listKind: 'followers',
          listLabel: 'Seguidores',
        }),
      }),
    );

    await vi.advanceTimersByTimeAsync(10);

    listener({ type: 'CONTACTS_TREE_BULK_STOP' }, { id: 'ext-contacts-tree-id' }, vi.fn());

    const payloadResp = vi.fn();
    listener(
      { type: 'CONTACTS_TREE_BULK_GET_PAYLOAD' },
      { id: 'ext-contacts-tree-id' },
      payloadResp,
    );
    expect(payloadResp).toHaveBeenCalledWith(
      expect.objectContaining({
        ok: true,
        payload: expect.objectContaining({
          type: 'CONTACTS_TREE_BULK_PROFILE_CAPTURE',
          platform: 'instagram',
          listKind: 'followers',
          sourceUrl: 'https://www.instagram.com/ariel.owner/followers/',
          profiles: [
            expect.objectContaining({
              handle: 'sofia.mendez',
              displayName: 'Sofía Méndez',
              profileUrl: 'https://www.instagram.com/sofia.mendez/',
              photo: null,
            }),
          ],
        }),
      }),
    );
    expect(JSON.stringify(payloadResp.mock.calls[0]?.[0])).not.toContain('cdninstagram.com');
  });

  it('does not falsely detect unrelated Instagram dialogs using div[role="button"] Following as a list modal', () => {
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: new URL('https://www.instagram.com/ariel.owner/'),
    });

    document.body.innerHTML = `
      <div role="dialog">
        <h1>Me gusta</h1>
        <div>
          <a href="/sofia.mendez/">sofia.mendez</a>
          <div role="button"><span>Following</span></div>
        </div>
      </div>
    `;

    new Function(extractorsSource)();
    const extractors = (
      globalThis as unknown as {
        ContactsTreeExtractors: {
          detectListRouteFromDocument: (doc: Document, pageUrl: string) => unknown;
        };
      }
    ).ContactsTreeExtractors;

    expect(
      extractors.detectListRouteFromDocument(document, 'https://www.instagram.com/ariel.owner/'),
    ).toBeNull();
  });

  it('clears stale bulk listRoute/state when Instagram modal closes, switches kind, or navigates to another profile', async () => {
    const listeners: RuntimeMessageListener[] = [];
    setMockChrome({
      runtime: {
        id: 'ext-contacts-tree-id',
        sendMessage: vi.fn(() => Promise.resolve()),
        onMessage: {
          addListener: (listener) => {
            listeners.push(listener);
          },
        },
      },
    });

    Object.defineProperty(window, 'location', {
      configurable: true,
      value: new URL('https://www.instagram.com/ariel.owner/'),
    });

    document.body.innerHTML = `
      <div role="dialog">
        <h1>Seguidores</h1>
        <div role="listitem">
          <a href="/sofia.mendez/">sofia.mendez</a>
          <span dir="auto">Sofía Méndez</span>
        </div>
      </div>
    `;

    new Function(extractorsSource)();
    new Function(imageCropSource)();
    new Function(extractorSource)();

    const listener = listeners[0]!;

    listener(
      { type: 'CONTACTS_TREE_BULK_START', stepDelayMs: 100 },
      { id: 'ext-contacts-tree-id' },
      vi.fn(),
    );
    await vi.advanceTimersByTimeAsync(10);
    listener({ type: 'CONTACTS_TREE_BULK_STOP' }, { id: 'ext-contacts-tree-id' }, vi.fn());

    // Closing the modal after stopping must allow single-profile capture again (listRoute: null).
    document.body.innerHTML = '<header><h1>ariel.owner</h1></header>';
    const closedStatusResp = vi.fn();
    listener({ type: 'CONTACTS_TREE_BULK_STATUS' }, { id: 'ext-contacts-tree-id' }, closedStatusResp);
    expect(closedStatusResp).toHaveBeenCalledWith(
      expect.objectContaining({
        ok: true,
        listRoute: null,
      }),
    );

    // Opening the Seguidos modal must not report stale Seguidores counts/listKind in state.
    document.body.innerHTML = `
      <div role="dialog">
        <h1>Seguidos</h1>
        <div role="listitem">
          <a href="/martin.rios/">martin.rios</a>
          <span dir="auto">Martín Ríos</span>
        </div>
      </div>
    `;
    const switchedStatusResp = vi.fn();
    listener(
      { type: 'CONTACTS_TREE_BULK_STATUS' },
      { id: 'ext-contacts-tree-id' },
      switchedStatusResp,
    );
    expect(switchedStatusResp).toHaveBeenCalledWith(
      expect.objectContaining({
        ok: true,
        listRoute: expect.objectContaining({
          listKind: 'following',
          listLabel: 'Seguidos',
        }),
        state: expect.objectContaining({
          status: 'idle',
          capturedCount: 0,
        }),
      }),
    );

    // SPA navigation to another profile must not leak the previous profile's bulk listRoute.
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: new URL('https://www.instagram.com/sofia.mendez/'),
    });
    document.body.innerHTML = '<header><h1>sofia.mendez</h1></header>';
    const navigatedStatusResp = vi.fn();
    listener(
      { type: 'CONTACTS_TREE_BULK_STATUS' },
      { id: 'ext-contacts-tree-id' },
      navigatedStatusResp,
    );
    expect(navigatedStatusResp).toHaveBeenCalledWith(
      expect.objectContaining({
        ok: true,
        listRoute: null,
      }),
    );
  });
});
