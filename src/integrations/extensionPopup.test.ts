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
      value: new URL('https://contacts-tree.vercel.app/'),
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
      'https://contacts-tree.vercel.app',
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
});
