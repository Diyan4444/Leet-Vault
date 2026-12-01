/** window.postMessage protocol between the MAIN-world page bridge and the content script. */
export const BRIDGE = {
  CHANNEL: 'LEET_VAULT_BRIDGE',
  SUBMITTED: 'SUBMITTED',
  RESULT: 'RESULT',
} as const;
