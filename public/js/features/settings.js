// Feature: settings popup and REST authorisation.
import { isAuthorized } from '../lib/trello-api.js';
import { KEYS } from '../config.js';
import { remove } from '../lib/storage.js';
import { viewUrl } from '../lib/util.js';

export function showSettings(t) {
  return t.popup({ title: 'Clerkly settings', url: viewUrl('settings.html'), height: 420 });
}

/**
 * The same settings in a modal, opened from Clerkly itself (card back → ⚙ Settings). A second
 * way in, for Trello apps where the Power-Up menu's settings popup does not open.
 */
export function showSettingsModal(t) {
  return t.modal({ title: 'Clerkly settings', url: viewUrl('settings.html'), fullscreen: false, height: 560 });
}

export async function authorizationStatus(t) {
  return { authorized: await isAuthorized(t) };
}

/**
 * Sign-in runs in a modal, not a popover: Trello closes popovers when focus moves to
 * the sign-in window, and the result would then have nowhere to go.
 * `onClose` runs when the modal closes (e.g. to refresh the page that asked).
 */
export function openAuthorize(t, onClose) {
  return t.modal({ title: 'Authorise Clerkly', url: viewUrl('authorize.html'), fullscreen: false, height: 340, callback: onClose ? () => onClose() : undefined });
}

export function showAuthorization(t) {
  return openAuthorize(t);
}

export async function removeData(t) {
  await Promise.all(Object.values(KEYS).map((key) => remove(t, 'board', key).catch(() => {})));
}
