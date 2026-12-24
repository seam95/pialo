import React from 'react';
import type { ExtraProps } from 'streamdown';
import { Icon } from '@/components/icon/Icon';
import { FileTypeIcon } from '@/components/icons/FileTypeIcon';

import { isAppLinkUrl, isExternalHttpUrl, isMailtoUrl } from '@/lib/url';
import { classifyLinkIcon, type LinkIconSpec } from './linkIcon';
import { useLazyLinkFavicon } from '@/hooks/useLazyLinkFavicon';
import { parseSessionLink } from '@/lib/sessionLinks';
import { openSessionLink } from '@/lib/router/openSessionFromRoute';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { appOwnOrigins } from '@/lib/router/appOrigins';
import { sessionLinkKey } from '@/lib/sessionLinks';
import { SessionMentionChipsContext } from '../message/parts/sessionMentionChips';
import { SessionMentionChipButton } from '../message/parts/SessionMentionChipButton';


import { useI18n } from '@/lib/i18n';
import { attachmentBasename } from '@/lib/attachmentIdentity';
import { ensureFileTypeSymbol } from '@/lib/fileTypeIcons';
import { parseAttachmentHref, parseCommandHref, parseSkillHref, COMMAND_TOKEN_CLASS, INLINE_REFERENCE_CHIP_CLASS, INTERACTIVE_REFERENCE_CHIP_CLASS, REFERENCE_CHIP_LABEL_CLASS } from '@/lib/messages/inlineMessageLinks';
import { openAppLinkWithConfirmation } from '../appLinkConfirmation';
import { useOpenChatLink } from '../useOpenChatLink';
import { useMarkdownPresentation, type FileReferenceSource } from './MarkdownPresentationContext';
import { activateMarkdownFile, resolveMarkdownFile, useOpenMarkdownFile, useOpenTappedMarkdownFile, useRevealMarkdownPath } from './markdownFileReferences';
import { localPathFromFileUrl } from '../fileReferenceParser';
import { MarkdownMediaLinkContext, useMarkdownMedia } from './markdown-media-context';
import { openMarkdownDocumentLink } from '@/components/views/files/previews/useMarkdownLocalAssets';
import { startDesktopFileDownload } from './fileDownloadLink';

function useConfirmedInlineFile(raw: string, inputKind: FileReferenceSource = 'path'): string | null {
  const { directory, fileReferences, confirmFile } = useMarkdownPresentation();
  const runtimeKey = getRuntimeKey();
  const [confirmed, setConfirmed] = React.useState<{ raw: string; inputKind: FileReferenceSource; directory: string; runtimeKey: string; path: string } | null>(null);
  React.useEffect(() => {
    if (!fileReferences) return;
    let active = true;
    void confirmFile(raw, inputKind).then((path) => {
      if (active && runtimeKey === getRuntimeKey()) setConfirmed(path ? { raw, inputKind, directory, runtimeKey, path } : null);
    });
    return () => { active = false; };
  }, [raw, inputKind, directory, fileReferences, runtimeKey, confirmFile]);
  return fileReferences && confirmed?.raw === raw && confirmed.inputKind === inputKind && confirmed.directory === directory && confirmed.runtimeKey === runtimeKey ? confirmed.path : null;
}

const SHORT_INLINE_CODE_CHARS = 32;
const InsideFileLinkContext = React.createContext(false);

export function MarkdownInlineCode({ children, node: _node, ...props }: React.ComponentProps<'code'> & ExtraProps) {
  const insideFileLink = React.useContext(InsideFileLinkContext);
  const raw = _node?.children.map((child) => child.type === 'text' ? child.value : '').join('') ?? '';
  const confirmedPath = useConfirmedInlineFile(raw);
  const path = insideFileLink ? null : confirmedPath;
  const open = useOpenMarkdownFile();
  const openTapped = useOpenTappedMarkdownFile();
  const { directory, fileNavigation, fileReferences } = useMarkdownPresentation();
  const activate = (event: React.MouseEvent | React.KeyboardEvent) => {
    if (path) activateMarkdownFile(event, (external) => { void open(raw, path, external); });
  };
  const checksOnTap = !insideFileLink && fileNavigation && !fileReferences && resolveMarkdownFile(raw, directory) !== null;
  const tap = (event: React.MouseEvent) => {
    if (event.currentTarget.closest('a, button, [role="button"], summary')) return;
    activateMarkdownFile(event, () => { void openTapped(raw); });
  };
  return (
    <code
      {...props}
      dir="ltr"
      data-streamdown="inline-code"
      data-short={raw.length > 0 && raw.length <= SHORT_INLINE_CODE_CHARS ? '' : undefined}
      data-pialo-file-link={path ? 'true' : undefined}
      data-pialo-file-ref={path ? raw : undefined}
      data-pialo-file-path={path ?? undefined}
      role={path ? 'button' : undefined}
      tabIndex={path ? 0 : undefined}
      onClick={path ? activate : checksOnTap ? tap : undefined}
      onKeyDown={path ? activate : undefined}
    >
      {path ? <FileTypeIcon filePath={path} className="me-1 inline-block size-[1em] align-[-0.14em]" /> : null}
      {children}
    </code>
  );
}

export function MarkdownLink(props: React.ComponentProps<'a'> & ExtraProps) {
  const { purpose } = useMarkdownPresentation();
  if (purpose) {
    const { node: _node, children, ...rest } = props;
    return (
      <a {...rest}>
        <MarkdownMediaLinkContext.Provider value={true}>{children}</MarkdownMediaLinkContext.Provider>
      </a>
    );
  }
  return <ScreenMarkdownLink {...props} />;
}

const FAVICON_ENDPOINT = 'https://t2.gstatic.com/faviconV2';

const publicFaviconUrl = (publicHost: string): string => (
  `${FAVICON_ENDPOINT}?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&nfrp=2&url=${encodeURIComponent(`https://${publicHost}`)}&size=32`
);

function LinkFavicon({ spec }: { spec: LinkIconSpec }) {
  const src = spec.publicHost ? publicFaviconUrl(spec.publicHost) : null;
  const { hostRef, loadedSrc, clearLoaded } = useLazyLinkFavicon(src);

  return (
    <span
      ref={hostRef}
      data-message-image-export-exclude="true"
      className="me-1 inline-flex size-[18px] items-center justify-center align-middle"
    >
      {loadedSrc === src && src ? (
        <img
          src={src}
          alt=""
          aria-hidden="true"
          referrerPolicy="no-referrer"
          decoding="async"
          className="size-3.5 rounded-sm"
          onError={clearLoaded}
        />
      ) : (
        <Icon name={spec.name} className="size-3.5 text-muted-foreground" />
      )}
    </span>
  );
}

const textOf = (node: ExtraProps['node']): string => {
  if (!node) return '';
  let text = '';
  const visit = (child: NonNullable<ExtraProps['node']>['children'][number]) => {
    if (child.type === 'text') text += child.value;
    else if (child.type === 'element') child.children.forEach(visit);
  };
  node.children.forEach(visit);
  return text.trim();
};

const modified = (event: React.MouseEvent | React.KeyboardEvent): boolean => event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;

function ScreenMarkdownLink({ href, children: originalChildren, node, ...props }: React.ComponentProps<'a'> & ExtraProps) {
  if (!href) {
    const { target: _target, rel: _rel, ...inert } = props;
    return <a {...inert}><MarkdownMediaLinkContext.Provider value={true}>{originalChildren}</MarkdownMediaLinkContext.Provider></a>;
  }
  return <ScreenMarkdownHref href={href} node={node} {...props}>{originalChildren}</ScreenMarkdownHref>;
}

function ScreenMarkdownHref({ href, children: originalChildren, node, ...props }: React.ComponentProps<'a'> & ExtraProps & { href: string }) {
  const children = <MarkdownMediaLinkContext.Provider value={true}>{originalChildren}</MarkdownMediaLinkContext.Provider>;
  const presentation = useMarkdownPresentation();
  const { directory } = presentation;
  const { t: _t } = useI18n();
  const openChatLink = useOpenChatLink(directory);
  const openFile = useOpenMarkdownFile();
  const openTapped = useOpenTappedMarkdownFile();
  const media = useMarkdownMedia();
  const text = textOf(node);
  const skill = parseSkillHref(href);
  const command = parseCommandHref(href);
  const attachment = parseAttachmentHref(href);
  const attachmentIconId = attachment?.iconId;
  React.useEffect(() => {
    if (attachmentIconId) void ensureFileTypeSymbol(attachmentIconId);
  }, [attachmentIconId]);
  const session = parseSessionLink(href, appOwnOrigins());
  const mentionChips = React.useContext(SessionMentionChipsContext);
  const mentionChip = session ? mentionChips.get(sessionLinkKey(session)) : undefined;
  const app = isAppLinkUrl(href);
  const file = presentation.fileNavigation && resolveMarkdownFile(href, directory, 'click', 'href');
  const revealPath = useRevealMarkdownPath();
  const folder = presentation.fileNavigation && !file && revealPath ? localPathFromFileUrl(href) : null;
  const probeHref = Boolean(command || file || folder || app || session || skill || attachment);
  const probe = probeHref ? href : text;
  const path = useConfirmedInlineFile(probe, probeHref ? 'href' : 'path');
  const textFile = Boolean(path && !probeHref);
  const external = isExternalHttpUrl(href);
  const mail = isMailtoUrl(href);
  const reference = node?.properties.dataTrReference !== undefined;
  const linkIcon = external && !path && !reference ? classifyLinkIcon(href) : null;
  const handleClick = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (media?.documentAssets && openMarkdownDocumentLink(event, media.documentAssets)) return;
    if (!modified(event) && startDesktopFileDownload(href)) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (textFile && path) {
      activateMarkdownFile(event, (external) => { void openFile(text, path, external); });
      return;
    }
    if (session) {
      if (!external || !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)) {
        event.preventDefault();
        void openSessionLink(session.sessionId, session.messageId);
        return;
      }
    }
    if (app) {
      event.preventDefault();
      event.stopPropagation();
      void openAppLinkWithConfirmation(href);
      return;
    }
    if (skill) return;
    if (file) {
      const link = event.currentTarget;
      activateMarkdownFile(event, (external) => {
        if (presentation.fileReferences) void openFile(href, path ?? undefined, external, 'href');
        else void openTapped(href, () => link instanceof Node && link.isConnected, 'href');
      });
      return;
    }
    if (folder && revealPath) {
      activateMarkdownFile(event, () => revealPath(folder));
      return;
    }
    if (href.startsWith('#') && !media?.documentAssets) {
      event.preventDefault();
      let id = href.slice(1);
      try {
        id = decodeURIComponent(id);
      } catch {
        void 0;
      }
      const root = event.currentTarget.closest('[data-markdown-content]');
      const target = root ? Array.from(root.querySelectorAll<HTMLElement>('[id]')).find((element) => element.id === id) : null;
      target?.scrollIntoView({ block: 'nearest' });
      return;
    }
    if ((external || mail) && !presentation.disableLinkSafety && !modified(event)) {
      event.preventDefault();
      event.stopPropagation();
      openChatLink(href);
    }
  };
  if (command) {
    return <span className={`${COMMAND_TOKEN_CLASS} px-1 py-px`}>{children}</span>;
  }
  if (attachment) {
    return (
      <span
        className={attachment.openable ? INTERACTIVE_REFERENCE_CHIP_CLASS : INLINE_REFERENCE_CHIP_CLASS}
        data-attachment-citation={attachment.iconId}
        data-attachment-open={attachment.openable ? attachment.filename : undefined}
        role={attachment.openable ? 'button' : undefined}
        tabIndex={attachment.openable ? 0 : undefined}
        title={attachment.filename}
      >
        <svg className="size-[1.1em] shrink-0" aria-hidden="true"><use href={`#${attachment.iconId}`} /></svg>
        <span className={REFERENCE_CHIP_LABEL_CLASS}>{attachmentBasename(attachment.filename)}</span>
      </span>
    );
  }
  if (session && mentionChip) {
    return <SessionMentionChipButton chip={mentionChip} target={session} />;
  }
  return (
    <>
      {linkIcon && <LinkFavicon spec={linkIcon} />}
      <a
        {...props}
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        dir={text === href ? 'ltr' : props.dir}
        className={skill ? INTERACTIVE_REFERENCE_CHIP_CLASS : props.className}
        data-skill-name={skill ?? undefined}
        title={skill ? `$${skill}` : props.title}
        data-pialo-file-link={path ? 'true' : undefined}
        data-pialo-file-ref={path ? probe : undefined}
        data-pialo-file-path={path ?? undefined}
        onClick={handleClick}
        onAuxClick={(event) => {
          if (!app) return;
          event.preventDefault();
          if (event.button === 1) void openAppLinkWithConfirmation(href);
        }}
        onDragStart={app ? (event) => event.preventDefault() : undefined}
      >
        {skill && <Icon name="book-open" className="size-[1.1em] shrink-0" />}
        {!skill && path ? <FileTypeIcon filePath={path} className="me-1 inline-block size-[1em] align-[-0.14em]" /> : null}
        {skill ? (
          <span className={REFERENCE_CHIP_LABEL_CLASS}>{skill}</span>
        ) : path ? (
          <InsideFileLinkContext.Provider value={true}>{children}</InsideFileLinkContext.Provider>
        ) : children}
      </a>

    </>
  );
}
