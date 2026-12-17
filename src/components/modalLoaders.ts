import { lazy } from 'react';

const loadExtensionCapturePanel = () =>
  import('./ExtensionCapturePanel').then((module) => ({
    default: module.ExtensionCapturePanel,
  }));

const loadSocialImportDialog = () =>
  import('./SocialImportDialog').then((module) => ({
    default: module.SocialImportDialog,
  }));

export const LazyExtensionCapturePanel = lazy(loadExtensionCapturePanel);
export const LazySocialImportDialog = lazy(loadSocialImportDialog);

export function prefetchExtensionCapturePanel(): void {
  void loadExtensionCapturePanel();
}

export function prefetchSocialImportDialog(): void {
  void loadSocialImportDialog();
}
