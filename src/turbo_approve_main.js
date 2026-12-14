'use strict';

const { BrowserWindow, ipcMain } = require('electron');
const path = require('node:path');

const BACKGROUND_ARG = '--ag-ko-background-approval=';
let worker;

ipcMain.handle('ag-ko-check-background-approval', async (event, id) => {
  const frame = event.senderFrame;
  if (worker || typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id) || !frame || frame.parent) return false;
  const { getLocalHubWindows, getHubWebContents, loadHubWindowUrl, markWebviewPopupWindow } = require('./utils');
  const contents = getLocalHubWindows().map(getHubWebContents).filter(web => web && !web.isDestroyed());
  if (!contents.includes(event.sender)) return false;
  const source = new URL(frame.url);
  if ((source.protocol !== 'https:' && source.protocol !== 'http:') || (source.hostname !== '127.0.0.1' && source.hostname !== 'localhost') || !source.port) return false;
  const url = new URL(`/c/${id}`, source.origin);
  if (contents.some(web => {
    const current = web.getURL();
    return current === url.href || current.startsWith(`${url.href}?`) || current.startsWith(`${url.href}#`);
  })) return false;

  // The normal conversation UI resolves its own effective preset and handles the one-time consent.
  const window = new BrowserWindow({
    show: false, focusable: false, skipTaskbar: true, width: 1100, height: 750,
    webPreferences: {
      sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false,
      session: event.sender.session, preload: path.join(__dirname, 'preload.js'), additionalArguments: [BACKGROUND_ARG + id],
    },
  });
  worker = window;
  markWebviewPopupWindow(window);
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  const restrictOrigin = (navigation, target) => {
    const destination = typeof target === 'string' ? target : navigation.url;
    if (!URL.canParse(destination) || new URL(destination).origin !== url.origin) navigation.preventDefault();
  };
  window.webContents.on('will-navigate', restrictOrigin);
  window.webContents.on('will-redirect', restrictOrigin);
  try {
    return await new Promise(resolve => {
      const timeout = setTimeout(() => resolve(true), 10000);
      window.once('closed', () => { clearTimeout(timeout); resolve(true); });
      loadHubWindowUrl(window, url.href).catch(() => { clearTimeout(timeout); resolve(false); });
    });
  } finally {
    worker = null;
    if (!window.isDestroyed()) window.destroy();
  }
});
