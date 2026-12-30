import messages from './en.json' with { type: 'json' };
import type { Command, CommandArg, EventArgs, Listener, Listing, Picker, Studio } from './contracts';

export const desktop = !!window.studio;
export const isMac =
  window.studio?.platform === 'darwin' || (!desktop && navigator.platform.startsWith('Mac'));
export const modifier = isMac ? '\u2318' : 'Ctrl';

function browserClient() {
  let listener: Listener = () => {};
  let connected: Promise<string> | undefined;
  let session = '';
  const fragment = location.hash.slice(1);
  if (fragment) {
    sessionStorage.setItem('ct.access', fragment);
    history.replaceState(null, '', location.pathname);
  }
  const key = sessionStorage.getItem('ct.access');
  const headers = { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' };
  async function request<T>(command: string, arg?: unknown): Promise<T> {
    if (!key) throw new Error(messages.missingAccessKey);
    if (command !== 'connect') {
      connected ??= request<string>('connect').catch((error) => {
        connected = undefined;
        throw error;
      });
      session = await connected;
    }
    const res = await fetch('./api', {
      method: 'POST',
      headers,
      body: JSON.stringify({ id: session, command, arg }),
    });
    if (!res.ok || !res.body) throw new Error(messages.connectionFailure);
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let pending = '',
      value: T | undefined,
      received = false;
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      pending += chunk.value;
      let end;
      while ((end = pending.indexOf('\n')) !== -1) {
        const packet = JSON.parse(pending.slice(0, end));
        pending = pending.slice(end + 1);
        if (packet.error) throw new Error(packet.error);
        if (packet.type) listener(...([packet.type, packet.data] as EventArgs));
        else {
          value = packet.value;
          received = true;
        }
      }
    }
    if (!received) throw new Error(messages.disconnected);
    return value as T;
  }
  window.addEventListener('pagehide', (e) => {
    if (!e.persisted && session)
      void fetch('./api', {
        method: 'POST',
        headers,
        keepalive: true,
        body: JSON.stringify({ id: session, command: 'disconnect' }),
      }).catch(() => {});
  });
  return {
    listen(fn: Listener) {
      listener = fn;
      return () => {
        listener = () => {};
      };
    },
    async run(command: Command, arg?: unknown) {
      const value = await request<unknown>(command, arg);
      if (command === 'showReport' && typeof value === 'string') {
        const href = URL.createObjectURL(new Blob([value], { type: 'application/json' }));
        const link = document.createElement('a');
        link.download = 'analysis.relations.json';
        link.href = href;
        link.click();
        setTimeout(() => URL.revokeObjectURL(href), 10000);
      }
      return value;
    },
    browse: (folder: string, kind: string) => request<Listing>('browse', { folder, kind }),
  };
}

const web = desktop ? null : browserClient();
const host = window.studio ?? web!;
export function browse(folder: string, kind: string) {
  return web!.browse(folder, kind);
}
export function createClient(choose: (p: Picker) => void, fail: (message: string) => void) {
  async function dispatch(command: Command, arg?: unknown) {
    try {
      return await host.run(command, arg as CommandArg);
    } catch (error) {
      fail(error instanceof Error ? error.message : String(error));
      return null;
    }
  }
  const run: Studio['run'] = async (command, arg) => {
    if (
      web &&
      (command === 'pick' ||
        command === 'loadWorkspace' ||
        command === 'saveWorkspace' ||
        command === 'exportReport')
    ) {
      choose({ kind: command, revision: typeof arg === 'number' ? arg : undefined });
      return;
    }
    return dispatch(command, arg);
  };
  function confirm(picker: Picker, path: string) {
    const arg =
      picker.kind === 'pick'
        ? [path]
        : picker.kind === 'exportReport'
          ? { revision: picker.revision, file: path }
          : path;
    return dispatch(picker.kind, arg);
  }
  return { run, confirm, listen: host.listen };
}
