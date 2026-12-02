import React from 'react';
import { z } from 'zod';
import { runtimeFetch } from '@/lib/runtime-fetch';
import { getRuntimeUrlResolver } from '@/lib/runtime-url';
import { runtimeAssetsNeedFetch } from '@/lib/runtime-asset';
import { inlineRelayHtmlDocument } from '@/lib/relay/inline-document';
import { captureRuntimeInstance } from '@/lib/runtime-switch';
import { getActiveRelayTunnel } from '@/lib/relay/runtime-tunnel';


type HtmlPreviewRequest = { runtime?: string; relayActive?: boolean; path: string; directory: string; revision: string; outsideWorkspace: boolean };

type HtmlPreviewUrlState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; url: string; html?: string }
  | { status: 'error'; message: string };

type MintHtmlPreviewGrant = (request: HtmlPreviewRequest, signal: AbortSignal) => Promise<string>;

const previewGrantSchema = z.object({ grant: z.string().min(1) });

export const mintHtmlPreviewGrant = async (
  request: HtmlPreviewRequest,
  signal: AbortSignal,
  fetcher: typeof runtimeFetch = runtimeFetch,
): Promise<string> => {
  const response = await fetcher('/api/fs/preview', {
    method: 'POST',
    signal,
    query: {
      directory: request.directory || undefined,
      allowOutsideWorkspace: request.outsideWorkspace ? 'true' : undefined,
    },
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: request.path }),
  });
  if (!response.ok) {
    throw new Error(`Preview grant request failed (${response.status})`);
  }
  const parsed = previewGrantSchema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) {
    throw new Error('Preview grant response was invalid');
  }
  return parsed.data.grant;
};

export const htmlPreviewUrl = (grant: string, pagePath: string): string => {
  const encoded = pagePath.split('/').map((segment) => encodeURIComponent(segment)).join('/');
  const absolute = encoded.startsWith('/') ? encoded : `/${encoded}`;
  return getRuntimeUrlResolver().api(`/api/fs/preview/${encodeURIComponent(grant)}${absolute}`);
};

export const useHtmlPreviewUrl = (
  request: HtmlPreviewRequest | null,
  errorFallback: string,
  mint: MintHtmlPreviewGrant = mintHtmlPreviewGrant,
  inline = runtimeAssetsNeedFetch(),
): HtmlPreviewUrlState => {
  const [state, setState] = React.useState<HtmlPreviewUrlState>({ status: 'idle' });
  const runtime = request?.runtime ?? '';
  const relayActive = request?.relayActive ?? false;
  const path = request?.path ?? '';
  const directory = request?.directory ?? '';
  const revision = request?.revision ?? '';
  const outsideWorkspace = request?.outsideWorkspace ?? false;

  React.useEffect(() => {
    if (!path) {
      setState({ status: 'idle' });
      return;
    }
    const controller = new AbortController();
    const isSameRuntime = captureRuntimeInstance();
    const startingRelay = getActiveRelayTunnel();
    const isCurrentOwner = () => !controller.signal.aborted && isSameRuntime() && getActiveRelayTunnel() === startingRelay;
    setState({ status: 'loading' });
    const load = async () => {
      try {
        const grant = await mint({ runtime, relayActive, path, directory, revision, outsideWorkspace }, controller.signal);
        if (!isCurrentOwner()) return;
        const url = htmlPreviewUrl(grant, path);
        if (inline) {
          const html = await inlineRelayHtmlDocument({
            pageUrl: url,
            signal: controller.signal,
            fetchResource: (target, signal) => runtimeFetch(target, { signal }),
          });
          if (isCurrentOwner()) setState({ status: 'ready', url, html });
          return;
        }
        if (isCurrentOwner()) setState({ status: 'ready', url });
      } catch (error) {
        if (!isCurrentOwner()) return;
        setState({ status: 'error', message: error instanceof Error ? error.message : errorFallback });
      }
    };
    void load();
    return () => controller.abort();
  }, [runtime, relayActive, path, directory, revision, outsideWorkspace, errorFallback, mint, inline]);

  return state;
};
