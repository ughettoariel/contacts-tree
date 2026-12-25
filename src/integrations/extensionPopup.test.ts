import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import appBridgeSource from '../../extension/content/app-bridge.js?raw';
import extractorsSource from '../../extension/lib/extractors.js?raw';
import imageCropSource from '../../extension/lib/imageCrop.js?raw';
import popupHtml from '../../extension/popup/popup.html?raw';
import popupSource from '../../extension/popup/popup.js?raw';
import { encodeBytesToBase64 } from '../adapters';

const VALID_JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const VALID_JPEG_DATA_URL = `data:image/jpeg;base64,${encodeBytesToBase64(VALID_JPEG_BYTES)}`;

type RuntimeMessageListener = (
  message: unknown,
  sender: { id?: string },
  sendResponse: (response: unknown) => void,
) => boolean | void;

type TabUpdatedListener = (tabId: number, changeInfo: { status?: string }) => void;

interface MockChromeApi {
  runtime: {
    id: string;
    onMessage: {
      addListener: (listener: RuntimeMessageListener) => void;
    };
  };
  tabs: {
    query: ReturnType<typeof vi.fn>;
    sendMessage: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    create: ReturnType<typeof vi.fn>;
    onUpdated: {
      addListener: ReturnType<typeof vi.fn>;
      removeListener: ReturnType<typeof vi.fn>;
    };
  };
}

function setMockChrome(chromeMock: MockChromeApi | undefined): void {
  Object.defineProperty(globalThis, 'chrome', {
    configurable: true,
    writable: true,
    value: chromeMock,
  });
}

function loadExtensionHelpers(): void {
  new Function(extractorsSource)();
  new Function(imageCropSource)();
}

function mountPopupDom(): void {
  const parser = new DOMParser();
  const parsed = parser.parseFromString(popupHtml, 'text/html');
  document.body.innerHTML = parsed.body.innerHTML;
}

async function flushMicrotasks(): Promise<void> {
  for (let tick = 0; tick < 8; tick += 1) {
    await Promise.resolve();
  }
}

describe('extension app-bridge and popup delivery lifecycle', () => {
  const originalLocation = window.location;

  beforeEach(() => {
    document.body.innerHTML = '';
    setMockChrome(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    setMockChrome(undefined);
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: originalLocation,
    });
  });

  it('app-bridge rejects foreign sender IDs, unauthorized origins, and external photoUrl fields, and posts strictly to window.location.origin', () => {
    const listeners: RuntimeMessageListener[] = [];
    setMockChrome({
      runtime: {
        id: 'ext-contacts-tree-id',
        onMessage: {
          addListener: (listener) => {
            listeners.push(listener);
          },
        },
      },
      tabs: {
        query: vi.fn(),
        sendMessage: vi.fn(),
        update: vi.fn(),
        create: vi.fn(),
        onUpdated: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    });

    Object.defineProperty(window, 'location', {
      configurable: true,
      value: new URL('https://contacts-tree-ughetto.web.app/'),
    });

    const postMessageSpy = vi.spyOn(window, 'postMessage').mockImplementation(() => undefined);
    new Function(appBridgeSource)();
    expect(listeners).toHaveLength(1);
    const registeredListener = listeners[0]!;

    const validPayload = {
      type: 'CONTACTS_TREE_PROFILE_CAPTURE',
      version: 1,
      platform: 'linkedin',
      displayName: 'Bruno Díaz',
      handle: 'bruno-diaz',
      profileUrl: 'https://www.linkedin.com/in/bruno-diaz/',
      capturedAt: '2026-12-16T18:00:00.000Z',
      photo: {
        dataUrl: VALID_JPEG_DATA_URL,
        mimeType: 'image/jpeg',
        width: 512,
        height: 512,
        byteLength: VALID_JPEG_BYTES.byteLength,
      },
    };

    const foreignSendResponse = vi.fn();
    registeredListener?.(
      { type: 'CONTACTS_TREE_DELIVER_CAPTURE', payload: validPayload },
      { id: 'different-extension-id' },
      foreignSendResponse,
    );
    expect(foreignSendResponse).not.toHaveBeenCalled();
    expect(postMessageSpy).not.toHaveBeenCalled();

    const tamperedSendResponse = vi.fn();
    registeredListener?.(
      {
        type: 'CONTACTS_TREE_DELIVER_CAPTURE',
        payload: { ...validPayload, photoUrl: 'https://media.licdn.com/dms/image/hotlink.jpg' },
      },
      { id: 'ext-contacts-tree-id' },
      tamperedSendResponse,
    );
    expect(tamperedSendResponse).toHaveBeenCalledWith(expect.objectContaining({ ok: false }));
    expect(postMessageSpy).not.toHaveBeenCalled();

    const validSendResponse = vi.fn();
    registeredListener?.(
      { type: 'CONTACTS_TREE_DELIVER_CAPTURE', payload: validPayload },
      { id: 'ext-contacts-tree-id' },
      validSendResponse,
    );
    expect(validSendResponse).toHaveBeenCalledWith({ ok: true });
    expect(postMessageSpy).toHaveBeenCalledTimes(1);
    expect(postMessageSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        source: 'contacts-tree-extension',
        type: 'CONTACTS_TREE_PROFILE_CAPTURE',
        version: 1,
        payload: validPayload,
      }),
      'https://contacts-tree-ughetto.web.app',
    );
  });

  it('popup delivers capture to an existing Contacts Tree tab before activating it so Chromium does not close the popup mid-send', async () => {
    loadExtensionHelpers();
    mountPopupDom();

    const callOrder: string[] = [];
    const capturedPayload = {
      type: 'CONTACTS_TREE_PROFILE_CAPTURE',
      version: 1,
      platform: 'linkedin',
      displayName: 'Bruno Díaz',
      handle: 'bruno-diaz',
      profileUrl: 'https://www.linkedin.com/in/bruno-diaz/',
      capturedAt: '2026-12-16T18:00:00.000Z',
      photo: {
        dataUrl: VALID_JPEG_DATA_URL,
        mimeType: 'image/jpeg',
        width: 512,
        height: 512,
        byteLength: VALID_JPEG_BYTES.byteLength,
      },
    };

    const queryMock = vi.fn(async (queryInfo: { active?: boolean; url?: string }) => {
      if (queryInfo.active) {
        return [{ id: 10, windowId: 1, url: 'https://www.linkedin.com/in/bruno-diaz/' }];
      }
      if (queryInfo.url === 'http://localhost:5173/*') {
        return [{ id: 42, windowId: 1, url: 'http://localhost:5173/', status: 'complete' }];
      }
      return [];
    });

    const sendMessageMock = vi.fn(async (tabId: number, message: { type?: string }) => {
      if (tabId === 10 && message.type === 'CONTACTS_TREE_EXTRACT_PROFILE') {
        return { ok: true, payload: capturedPayload, avatarRect: null };
      }
      if (tabId === 42 && message.type === 'CONTACTS_TREE_DELIVER_CAPTURE') {
        callOrder.push('sendMessage:deliver');
        return { ok: true };
      }
      return { ok: false };
    });

    const updateMock = vi.fn(async (tabId: number, properties: { active?: boolean }) => {
      if (tabId === 42 && properties.active) {
        callOrder.push('tabs.update:active');
      }
      return { id: tabId };
    });

    setMockChrome({
      runtime: {
        id: 'ext-contacts-tree-id',
        onMessage: { addListener: vi.fn() },
      },
      tabs: {
        query: queryMock,
        sendMessage: sendMessageMock,
        update: updateMock,
        create: vi.fn(),
        onUpdated: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    });

    new Function(popupSource)();
    await flushMicrotasks();

    const captureButton = document.getElementById('capture-button') as HTMLButtonElement;
    captureButton.click();
    await flushMicrotasks();

    const manualPhotoFallback = document.getElementById('manual-photo-fallback') as HTMLElement;
    expect(manualPhotoFallback.hidden).toBe(true);

    const sendButton = document.getElementById('send-button') as HTMLButtonElement;
    sendButton.click();
    await flushMicrotasks();

    expect(callOrder).toEqual(['sendMessage:deliver', 'tabs.update:active']);
  });

  it('popup opens a new Contacts Tree tab in the background (active: false) and delivers capture before activating it', async () => {
    loadExtensionHelpers();
    mountPopupDom();

    const callOrder: string[] = [];
    const updatedListeners = new Set<TabUpdatedListener>();
    const capturedPayload = {
      type: 'CONTACTS_TREE_PROFILE_CAPTURE',
      version: 1,
      platform: 'x',
      displayName: 'Sofía Méndez',
      handle: 'sofiamendez',
      profileUrl: 'https://x.com/sofiamendez',
      capturedAt: '2026-12-16T18:00:00.000Z',
      photo: null,
    };

    const queryMock = vi.fn(async (queryInfo: { active?: boolean }) => {
      if (queryInfo.active) {
        return [{ id: 11, windowId: 1, url: 'https://x.com/sofiamendez' }];
      }
      return [];
    });

    const createMock = vi.fn(async (createProperties: { url?: string; active?: boolean }) => {
      callOrder.push(`tabs.create:active=${String(createProperties.active ?? true)}`);
      queueMicrotask(() => {
        for (const listener of updatedListeners) {
          listener(99, { status: 'complete' });
        }
      });
      return { id: 99, status: 'loading' };
    });

    const sendMessageMock = vi.fn(async (tabId: number, message: { type?: string }) => {
      if (tabId === 11 && message.type === 'CONTACTS_TREE_EXTRACT_PROFILE') {
        return { ok: true, payload: capturedPayload, avatarRect: null };
      }
      if (tabId === 99 && message.type === 'CONTACTS_TREE_DELIVER_CAPTURE') {
        callOrder.push('sendMessage:deliver');
        return { ok: true };
      }
      return { ok: false };
    });

    const updateMock = vi.fn(async (tabId: number, properties: { active?: boolean }) => {
      if (tabId === 99 && properties.active) {
        callOrder.push('tabs.update:active');
      }
      return { id: tabId };
    });

    setMockChrome({
      runtime: {
        id: 'ext-contacts-tree-id',
        onMessage: { addListener: vi.fn() },
      },
      tabs: {
        query: queryMock,
        sendMessage: sendMessageMock,
        update: updateMock,
        create: createMock,
        onUpdated: {
          addListener: vi.fn((listener: TabUpdatedListener) => updatedListeners.add(listener)),
          removeListener: vi.fn((listener: TabUpdatedListener) => updatedListeners.delete(listener)),
        },
      },
    });

    new Function(popupSource)();
    await flushMicrotasks();

    const captureButton = document.getElementById('capture-button') as HTMLButtonElement;
    captureButton.click();
    await flushMicrotasks();

    const sendButton = document.getElementById('send-button') as HTMLButtonElement;
    sendButton.click();
    await flushMicrotasks();

    expect(createMock).toHaveBeenCalledWith(expect.objectContaining({ active: false }));
    expect(callOrder).toEqual([
      'tabs.create:active=false',
      'sendMessage:deliver',
      'tabs.update:active',
    ]);
  });

  it('app-bridge validates CONTACTS_TREE_BULK_PROFILE_CAPTURE batches and rejects external CDN URL fields', () => {
    const listeners: RuntimeMessageListener[] = [];
    setMockChrome({
      runtime: {
        id: 'ext-contacts-tree-id',
        onMessage: {
          addListener: (listener) => {
            listeners.push(listener);
          },
        },
      },
      tabs: {
        query: vi.fn(),
        sendMessage: vi.fn(),
        update: vi.fn(),
        create: vi.fn(),
        onUpdated: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    });

    Object.defineProperty(window, 'location', {
      configurable: true,
      value: new URL('https://contacts-tree-ughetto.web.app/'),
    });

    const postMessageSpy = vi.spyOn(window, 'postMessage').mockImplementation(() => undefined);
    new Function(appBridgeSource)();
    const registeredListener = listeners[0]!;

    const validBatch = {
      type: 'CONTACTS_TREE_BULK_PROFILE_CAPTURE',
      version: 1,
      platform: 'instagram',
      listKind: 'following',
      sourceUrl: 'https://www.instagram.com/ariel/following/',
      capturedAt: '2026-12-25T18:00:00.000Z',
      profiles: [
        {
          platform: 'instagram',
          displayName: 'Sofía Méndez',
          handle: 'sofia.mendez',
          profileUrl: 'https://www.instagram.com/sofia.mendez/',
          capturedAt: '2026-12-25T18:00:00.000Z',
          photo: {
            dataUrl: VALID_JPEG_DATA_URL,
            mimeType: 'image/jpeg',
            width: 512,
            height: 512,
            byteLength: VALID_JPEG_BYTES.byteLength,
          },
        },
      ],
    };

    const tamperedResponse = vi.fn();
    registeredListener(
      {
        type: 'CONTACTS_TREE_DELIVER_CAPTURE',
        payload: {
          ...validBatch,
          profiles: [
            {
              ...validBatch.profiles[0],
              avatarUrl: 'https://scontent.cdninstagram.com/v/leaked.jpg',
            },
          ],
        },
      },
      { id: 'ext-contacts-tree-id' },
      tamperedResponse,
    );
    expect(tamperedResponse).toHaveBeenCalledWith(expect.objectContaining({ ok: false }));
    expect(postMessageSpy).not.toHaveBeenCalled();

    const validResponse = vi.fn();
    registeredListener(
      { type: 'CONTACTS_TREE_DELIVER_CAPTURE', payload: validBatch },
      { id: 'ext-contacts-tree-id' },
      validResponse,
    );
    expect(validResponse).toHaveBeenCalledWith({ ok: true });
    expect(postMessageSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        source: 'contacts-tree-extension',
        type: 'CONTACTS_TREE_BULK_PROFILE_CAPTURE',
        version: 1,
        payload: validBatch,
      }),
      'https://contacts-tree-ughetto.web.app',
    );
  });

  it('popup hides manual photo fallback when a 512x512 JPEG is present and drives bulk list state transitions', async () => {
    loadExtensionHelpers();
    mountPopupDom();

    const runtimeListeners: RuntimeMessageListener[] = [];
    const bulkBatchPayload = {
      type: 'CONTACTS_TREE_BULK_PROFILE_CAPTURE',
      version: 1,
      platform: 'instagram',
      listKind: 'following',
      sourceUrl: 'https://www.instagram.com/ariel/following/',
      capturedAt: '2026-12-25T18:00:00.000Z',
      profiles: [
        {
          platform: 'instagram',
          displayName: 'Sofía Méndez',
          handle: 'sofia.mendez',
          profileUrl: 'https://www.instagram.com/sofia.mendez/',
          capturedAt: '2026-12-25T18:00:00.000Z',
          photo: {
            dataUrl: VALID_JPEG_DATA_URL,
            mimeType: 'image/jpeg',
            width: 512,
            height: 512,
            byteLength: VALID_JPEG_BYTES.byteLength,
          },
        },
      ],
    };

    const sendMessageMock = vi.fn(async (tabId: number, message: { type?: string }) => {
      if (tabId === 21 && message.type === 'CONTACTS_TREE_BULK_STATUS') {
        return {
          ok: true,
          state: { status: 'idle', platform: 'instagram', listKind: 'following', listLabel: 'Seguidos', capturedCount: 0, photosCount: 0 },
        };
      }
      if (tabId === 21 && message.type === 'CONTACTS_TREE_BULK_START') {
        return {
          ok: true,
          state: { status: 'running', platform: 'instagram', listKind: 'following', listLabel: 'Seguidos', capturedCount: 0, photosCount: 0 },
        };
      }
      if (tabId === 21 && message.type === 'CONTACTS_TREE_BULK_PAUSE') {
        return {
          ok: true,
          state: { status: 'paused', platform: 'instagram', listKind: 'following', listLabel: 'Seguidos', capturedCount: 1, photosCount: 1 },
        };
      }
      if (tabId === 21 && message.type === 'CONTACTS_TREE_BULK_RESUME') {
        return {
          ok: true,
          state: { status: 'running', platform: 'instagram', listKind: 'following', listLabel: 'Seguidos', capturedCount: 1, photosCount: 1 },
        };
      }
      if (tabId === 21 && message.type === 'CONTACTS_TREE_BULK_STOP') {
        return {
          ok: true,
          state: { status: 'stopped', platform: 'instagram', listKind: 'following', listLabel: 'Seguidos', capturedCount: 1, photosCount: 1 },
        };
      }
      if (tabId === 21 && message.type === 'CONTACTS_TREE_BULK_GET_PAYLOAD') {
        return { ok: true, payload: bulkBatchPayload };
      }
      if (tabId === 55 && message.type === 'CONTACTS_TREE_DELIVER_CAPTURE') {
        return { ok: true };
      }
      return { ok: false };
    });

    setMockChrome({
      runtime: {
        id: 'ext-contacts-tree-id',
        onMessage: {
          addListener: (listener) => {
            runtimeListeners.push(listener);
          },
        },
      },
      tabs: {
        query: vi.fn(async (queryInfo: { active?: boolean; url?: string }) => {
          if (queryInfo.active) {
            return [{ id: 21, windowId: 1, url: 'https://www.instagram.com/ariel/following/' }];
          }
          if (queryInfo.url === 'https://contacts-tree-ughetto.web.app/*') {
            return [{ id: 55, windowId: 1, url: 'https://contacts-tree-ughetto.web.app/', status: 'complete' }];
          }
          return [];
        }),
        sendMessage: sendMessageMock,
        update: vi.fn(async (tabId: number) => ({ id: tabId })),
        create: vi.fn(),
        onUpdated: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    });

    new Function(popupSource)();
    await flushMicrotasks();

    const bulkCard = document.getElementById('bulk-card') as HTMLElement;
    const bulkStartButton = document.getElementById('bulk-start-button') as HTMLButtonElement;
    const bulkPauseButton = document.getElementById('bulk-pause-button') as HTMLButtonElement;
    const bulkStopButton = document.getElementById('bulk-stop-button') as HTMLButtonElement;
    const bulkSendButton = document.getElementById('bulk-send-button') as HTMLButtonElement;
    const bulkCount = document.getElementById('bulk-count') as HTMLElement;
    const appOriginSelect = document.getElementById('app-origin-select') as HTMLSelectElement;

    expect(bulkCard.hidden).toBe(false);
    expect(appOriginSelect.value).toBe('https://contacts-tree-ughetto.web.app');

    // Start -> live progress -> Pause -> Resume -> Stop -> Send batch
    bulkStartButton.click();
    await flushMicrotasks();
    expect(bulkPauseButton.hidden).toBe(false);
    expect(bulkPauseButton.textContent).toBe('Pausar');
    expect(bulkStopButton.hidden).toBe(false);

    runtimeListeners[0]?.(
      {
        type: 'CONTACTS_TREE_BULK_PROGRESS',
        state: {
          status: 'running',
          platform: 'instagram',
          listKind: 'following',
          listLabel: 'Seguidos',
          capturedCount: 1,
          photosCount: 1,
        },
      },
      { id: 'ext-contacts-tree-id' },
      vi.fn(),
    );
    expect(bulkCount.textContent).toBe('1 perfil capturado');

    bulkPauseButton.click();
    await flushMicrotasks();
    expect(bulkPauseButton.textContent).toBe('Reanudar');

    bulkPauseButton.click();
    await flushMicrotasks();
    expect(bulkPauseButton.textContent).toBe('Pausar');

    bulkStopButton.click();
    await flushMicrotasks();
    expect(bulkPauseButton.hidden).toBe(true);
    expect(bulkStopButton.hidden).toBe(true);

    bulkSendButton.click();
    await flushMicrotasks();
    expect(sendMessageMock).toHaveBeenCalledWith(
      55,
      expect.objectContaining({
        type: 'CONTACTS_TREE_DELIVER_CAPTURE',
        payload: expect.objectContaining({
          type: 'CONTACTS_TREE_BULK_PROFILE_CAPTURE',
          platform: 'instagram',
        }),
      }),
    );
  });

  it('popup shows bulk controls when Instagram profile URL has an open Seguidores modal detected by the content script', async () => {
    loadExtensionHelpers();
    mountPopupDom();

    const sendMessageMock = vi.fn(async (tabId: number, message: { type?: string }) => {
      if (tabId === 31 && message.type === 'CONTACTS_TREE_BULK_STATUS') {
        return {
          ok: true,
          state: {
            status: 'idle',
            platform: null,
            listKind: null,
            listLabel: null,
            capturedCount: 0,
            photosCount: 0,
          },
          listRoute: {
            platform: 'instagram',
            listKind: 'followers',
            listLabel: 'Seguidores',
            ownerHandle: 'ariel.owner',
            sourceUrl: 'https://www.instagram.com/ariel.owner/followers/',
          },
        };
      }
      if (tabId === 31 && message.type === 'CONTACTS_TREE_BULK_START') {
        return {
          ok: true,
          state: {
            status: 'running',
            platform: 'instagram',
            listKind: 'followers',
            listLabel: 'Seguidores',
            capturedCount: 0,
            photosCount: 0,
          },
        };
      }
      return { ok: false };
    });

    setMockChrome({
      runtime: {
        id: 'ext-contacts-tree-id',
        onMessage: { addListener: vi.fn() },
      },
      tabs: {
        query: vi.fn(async (queryInfo: { active?: boolean }) => {
          if (queryInfo.active) {
            return [{ id: 31, windowId: 1, url: 'https://www.instagram.com/ariel.owner/' }];
          }
          return [];
        }),
        sendMessage: sendMessageMock,
        update: vi.fn(async (tabId: number) => ({ id: tabId })),
        create: vi.fn(),
        onUpdated: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    });

    new Function(popupSource)();
    await flushMicrotasks();

    const platformBadge = document.getElementById('platform-badge') as HTMLElement;
    const bulkCard = document.getElementById('bulk-card') as HTMLElement;
    const captureButton = document.getElementById('capture-button') as HTMLButtonElement;
    const bulkStartButton = document.getElementById('bulk-start-button') as HTMLButtonElement;
    const bulkPauseButton = document.getElementById('bulk-pause-button') as HTMLButtonElement;

    expect(platformBadge.textContent).toBe('Instagram · Seguidores');
    expect(bulkCard.hidden).toBe(false);
    expect(captureButton.hidden).toBe(true);

    bulkStartButton.click();
    await flushMicrotasks();
    expect(sendMessageMock).toHaveBeenCalledWith(31, { type: 'CONTACTS_TREE_BULK_START' });
    expect(bulkPauseButton.hidden).toBe(false);
  });

  it('popup keeps single-profile capture available and hints to reload the tab when the content script is not loaded yet', async () => {
    loadExtensionHelpers();
    mountPopupDom();

    setMockChrome({
      runtime: {
        id: 'ext-contacts-tree-id',
        onMessage: { addListener: vi.fn() },
      },
      tabs: {
        query: vi.fn(async (queryInfo: { active?: boolean }) => {
          if (queryInfo.active) {
            return [{ id: 32, windowId: 1, url: 'https://www.instagram.com/ariel.owner/' }];
          }
          return [];
        }),
        sendMessage: vi.fn(async () => {
          throw new Error('Could not establish connection. Receiving end does not exist.');
        }),
        update: vi.fn(async (tabId: number) => ({ id: tabId })),
        create: vi.fn(),
        onUpdated: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    });

    new Function(popupSource)();
    await flushMicrotasks();

    const platformBadge = document.getElementById('platform-badge') as HTMLElement;
    const tabHint = document.getElementById('tab-hint') as HTMLElement;
    const bulkCard = document.getElementById('bulk-card') as HTMLElement;
    const captureButton = document.getElementById('capture-button') as HTMLButtonElement;

    expect(platformBadge.textContent).toBe('Instagram');
    expect(bulkCard.hidden).toBe(true);
    expect(captureButton.hidden).toBe(false);
    expect(captureButton.disabled).toBe(false);
    expect(tabHint.textContent).toContain('recargá la pestaña');
  });
});
