import { KEY } from './state.js';

const CHANNEL_NAME = 'soccerbot-sync';

export function createSync({ onAction, onReload }) {
  let channel = null;
  if ('BroadcastChannel' in window) {
    channel = new BroadcastChannel(CHANNEL_NAME);
    channel.addEventListener('message', event => {
      if (event.data?.kind === 'action' && event.data.action) onAction(event.data.action);
    });
  }

  if (!channel) {
    window.addEventListener('storage', event => {
      if (event.key === KEY) onReload();
    });
  }

  return {
    broadcast(action) {
      channel?.postMessage({ kind: 'action', action });
    },
    close() {
      channel?.close();
      channel = null;
    }
  };
}
