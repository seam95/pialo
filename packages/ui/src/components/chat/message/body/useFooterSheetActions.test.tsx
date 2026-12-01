import React from 'react';
import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { I18nProvider } from '@/lib/i18n';
import { useFooterSheetActions } from './useFooterSheetActions';

const Probe = ({ onForkFromHere }: { onForkFromHere?: () => void }) => {
  const actions = useFooterSheetActions({
    assistantPlanText: '',
    contextPinPending: undefined,
    contextPinned: undefined,
    extraActions: undefined,
    hasCopyableText: true,
    isFooterTTSPlaying: false,
    onCopyFooter: () => undefined,
    onCopyLink: undefined,
    onForkFromHere,
    onSelectMessages: undefined,
    onToggleContextPin: undefined,
    playFooterTTS: async () => undefined,
    shareTurnAsImage: async () => undefined,
    showMessageTTSButtons: false,
    stopFooterTTS: () => undefined,
  });
  return (
    <span
      data-all={actions.map((action) => `${action.id}:${action.onPointerRow ? 'row' : 'menu'}`).join(',')}
      data-menu={actions.filter((action) => !action.onPointerRow).map((action) => action.id).join(',')}
    />
  );
};

const render = (onForkFromHere?: () => void) => renderToStaticMarkup(
  <I18nProvider>
    <Probe onForkFromHere={onForkFromHere} />
  </I18nProvider>,
);

describe('useFooterSheetActions', () => {
  test('keeps the fork row in the mobile sheet and out of the desktop menu', () => {
    const markup = render(() => undefined);
    expect(markup).toContain('data-all="copy:row,fork:row,share-image:menu"');
    expect(markup).toContain('data-menu="share-image"');
  });

  test('leaves the fork row out when the reply cannot be forked', () => {
    const markup = render(undefined);
    expect(markup).toContain('data-all="copy:row,share-image:menu"');
    expect(markup).not.toContain('fork:row');
  });
});
