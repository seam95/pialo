import { expect, spyOn, test } from 'bun:test';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Window } from 'happy-dom';
import type { BackgroundCommandOutputOptions, BackgroundCommandOutputResult, WireBackgroundCommand } from '@pialo/contracts';
import { piClient } from '@/lib/pi/client';
import { useBackgroundCommandOutput, type BackgroundCommandPollScheduler } from './useBackgroundCommandOutput';

const COMMAND_ID = 'bg-22222222-2222-4222-8222-222222222222';

const command = (status: WireBackgroundCommand['status']): WireBackgroundCommand => ({
  id: COMMAND_ID,
  command: 'sleep 60',
  status,
  startedAt: 1000,
  endedAt: status === 'running' ? undefined : 2000,
  truncated: false,
  directory: '/repo',
});

const withDom = async (run: (host: HTMLDivElement, root: Root) => Promise<void>) => {
  const dom = new Window({ url: 'http://localhost' });
  const globals = {
    window: dom,
    document: dom.document,
    localStorage: dom.localStorage,
    sessionStorage: dom.sessionStorage,
    HTMLElement: dom.HTMLElement,
    Element: dom.Element,
    Node: dom.Node,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const previous = Object.keys(globals).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
  for (const [name, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const host = document.createElement('div');
  document.body.append(host);
  const root: Root = createRoot(host);
  try {
    await run(host, root);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
};

const flush = async () => {
  for (let index = 0; index < 12; index += 1) {
    await act(async () => { await Promise.resolve(); });
  }
};

test('a collapsed card reads nothing and an expanded settled card shows the last tail', async () => {
  await withDom(async (host, root) => {
    const Probe: React.FC<{ enabled: boolean }> = ({ enabled }) => {
      const { output, settled } = useBackgroundCommandOutput('ses_1', COMMAND_ID, enabled);
      return <span>{`${settled ? 'settled' : 'live'}:${output}`}</span>;
    };
    const reads: string[] = [];
    const spy = spyOn(piClient, 'backgroundCommandOutput').mockImplementation(async () => {
      reads.push(COMMAND_ID);
      return { command: command('exited'), output: 'final tail\n' };
    });
    try {
      await act(async () => root.render(<Probe enabled={false} />));
      expect(reads).toEqual([]);

      await act(async () => root.render(<Probe enabled />));
      await flush();
      expect(reads).toEqual([COMMAND_ID]);
      expect(host.textContent).toBe('settled:final tail\n');
    } finally {
      spy.mockRestore();
    }
  });
});

test('polls with ifTotalBytesChanged, preserves output on error, pauses when loading earlier, and resumes on followLatest', async () => {
  await withDom(async (host, root) => {
    const timers = new Map<number, () => void>();
    let nextId = 1;
    const scheduler: BackgroundCommandPollScheduler = {
      setTimeout: (cb) => {
        const id = nextId++;
        timers.set(id, cb);
        return id;
      },
      clearTimeout: (id) => {
        timers.delete(id);
      },
    };
    let latestState: ReturnType<typeof useBackgroundCommandOutput> | undefined;
    const Probe: React.FC = () => {
      latestState = useBackgroundCommandOutput('ses_1', COMMAND_ID, true, scheduler);
      return <span>{`${latestState.following ? 'follow' : 'paused'}:${latestState.error ? 'err' : 'ok'}:${latestState.output}`}</span>;
    };

    const requests: Array<BackgroundCommandOutputOptions | undefined> = [];
    const responses: Array<BackgroundCommandOutputResult | Error> = [
      {
        command: command('running'),
        output: 'line-201\nline-202',
        page: {
          startLine: 201,
          endLine: 202,
          totalLines: 202,
          totalBytes: 100,
          hasMoreBefore: true,
          hasMoreAfter: false,
          truncated: true,
          unchanged: false,
        },
      },
      {
        command: command('running'),
        output: '',
        page: {
          startLine: 203,
          endLine: 202,
          totalLines: 202,
          totalBytes: 100,
          hasMoreBefore: true,
          hasMoreAfter: false,
          truncated: true,
          unchanged: true,
        },
      },
      new Error('transient'),
      {
        command: command('running'),
        output: 'line-199\nline-200',
        page: {
          startLine: 199,
          endLine: 200,
          totalLines: 202,
          totalBytes: 100,
          hasMoreBefore: true,
          hasMoreAfter: true,
          truncated: true,
          unchanged: false,
        },
      },
      {
        command: command('exited'),
        output: 'line-201\nline-203',
        page: {
          startLine: 201,
          endLine: 203,
          totalLines: 203,
          totalBytes: 120,
          hasMoreBefore: true,
          hasMoreAfter: false,
          truncated: true,
          unchanged: false,
        },
      },
    ];
    const spy = spyOn(piClient, 'backgroundCommandOutput').mockImplementation(async (_sessionId, _commandId, options) => {
      requests.push(options);
      const next = responses.shift();
      if (next instanceof Error) throw next;
      if (!next) throw new Error('unexpected call');
      return next;
    });
    try {
      await act(async () => root.render(<Probe />));
      await flush();
      expect(requests[0]).toEqual({ limit: 200, maxBytes: 16_384 });
      expect(host.textContent).toBe('follow:ok:line-201\nline-202');

      const [pollId, pollCb] = [...timers.entries()][0]!;
      timers.delete(pollId);
      await act(async () => { pollCb(); });
      await flush();
      expect(requests[1]).toEqual({ limit: 200, maxBytes: 16_384, ifTotalBytesChanged: 100 });
      expect(host.textContent).toBe('follow:ok:line-201\nline-202');

      const [pollId2, pollCb2] = [...timers.entries()][0]!;
      timers.delete(pollId2);
      await act(async () => { pollCb2(); });
      await flush();
      expect(host.textContent).toBe('follow:err:line-201\nline-202');

      await act(async () => { latestState?.loadEarlier(); });
      await flush();
      expect(requests[3]).toEqual({ beforeLine: 201, limit: 200, maxBytes: 16_384 });
      expect(timers.size).toBe(0);
      expect(host.textContent).toBe('paused:ok:line-199\nline-200\nline-201\nline-202');

      await act(async () => { latestState?.followLatest(); });
      await flush();
      expect(requests[4]).toEqual({ limit: 200, maxBytes: 16_384 });
      expect(host.textContent).toBe('follow:ok:line-201\nline-203');
      expect(latestState?.settled).toBe(true);
      expect(timers.size).toBe(0);
    } finally {
      spy.mockRestore();
    }
  });
});

test('preserves empty boundary line and replaces instead of merging across a gap', async () => {
  await withDom(async (host, root) => {
    let latestState: ReturnType<typeof useBackgroundCommandOutput> | undefined;
    const Probe: React.FC = () => {
      latestState = useBackgroundCommandOutput('ses-gap', COMMAND_ID, true);
      return <div>{`${latestState.page?.startLine ?? 0}-${latestState.page?.endLine ?? 0}:${JSON.stringify(latestState.output)}`}</div>;
    };

    const responses: BackgroundCommandOutputResult[] = [
      {
        command: { ...command('exited'), id: COMMAND_ID, endedAt: 2, exitCode: 0, truncated: true },
        output: 'error',
        page: {
          startLine: 10,
          endLine: 10,
          totalLines: 10,
          totalBytes: 20,
          hasMoreBefore: true,
          hasMoreAfter: false,
          truncated: true,
          unchanged: false,
        },
      },
      {
        command: { ...command('exited'), id: COMMAND_ID, endedAt: 2, exitCode: 0, truncated: true },
        output: '',
        page: {
          startLine: 9,
          endLine: 9,
          totalLines: 10,
          totalBytes: 20,
          hasMoreBefore: true,
          hasMoreAfter: true,
          truncated: true,
          unchanged: false,
        },
      },
      {
        command: { ...command('exited'), id: COMMAND_ID, endedAt: 2, exitCode: 0, truncated: true },
        output: 'head',
        page: {
          startLine: 1,
          endLine: 1,
          totalLines: 10,
          totalBytes: 20,
          hasMoreBefore: false,
          hasMoreAfter: true,
          truncated: true,
          unchanged: false,
          issue: 'command_limit',
          retainedEndLine: 1,
        },
      },
    ];
    const spy = spyOn(piClient, 'backgroundCommandOutput').mockImplementation(async () => {
      const next = responses.shift();
      if (!next) throw new Error('unexpected call');
      return next;
    });
    try {
      await act(async () => root.render(<Probe />));
      await flush();
      expect(host.textContent).toBe('10-10:"error"');

      await act(async () => { latestState?.loadEarlier(); });
      await flush();
      expect(host.textContent).toBe('9-10:"\\nerror"');

      await act(async () => { latestState?.loadEarlier(); });
      await flush();
      expect(host.textContent).toBe('1-1:"head"');
    } finally {
      spy.mockRestore();
    }
  });
});
