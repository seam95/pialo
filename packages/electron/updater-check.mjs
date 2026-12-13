const MISSING_UPDATE_FEED_RE =
  /404|ENOTFOUND|Cannot find (?:channel|latest)|latest-linux(?:-arm64)?\.yml|HttpError:\s*404|status code 404/i;

const isMissingUpdateFeedError = (error) => {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return MISSING_UPDATE_FEED_RE.test(message);
};

const NETWORK_ERROR_RE = /net::(ERR_[A-Z_]+)|\b(ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH)\b/;

export const describeCheckFailure = (error) => {
  const message = error instanceof Error ? error.message : String(error ?? '');
  const status = Number(error?.statusCode ?? /^(?:HttpError:\s*)?(\d{3})\b/.exec(message)?.[1]);
  if (Number.isInteger(status) && status >= 400) return `HTTP ${status}`;
  const network = NETWORK_ERROR_RE.exec(message);
  if (network) return network[1] ?? network[2];
  return message.split('\n')[0].trim().slice(0, 200) || 'unknown error';
};

const HTML_TAG_HINT_RE = /<\/?(?:p|div|ul|ol|li|br|h[1-6]|a|strong|b|em|i|code|pre)\b/i;

const NAMED_HTML_ENTITIES = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

const isSafeUnicodeScalar = (codePoint) => (
  Number.isInteger(codePoint)
  && codePoint >= 0
  && codePoint <= 0x10ffff
  && (codePoint < 0xd800 || codePoint > 0xdfff)
);

const decodeHtmlEntities = (value) => value.replace(
  /&(nbsp|amp|lt|gt|quot|apos|#(\d+)|#x([0-9a-f]+));/gi,
  (match, named, decimal, hex) => {
    if (decimal !== undefined) {
      const codePoint = Number.parseInt(decimal, 10);
      return isSafeUnicodeScalar(codePoint) ? String.fromCodePoint(codePoint) : match;
    }
    if (hex !== undefined) {
      const codePoint = Number.parseInt(hex, 16);
      return isSafeUnicodeScalar(codePoint) ? String.fromCodePoint(codePoint) : match;
    }
    return NAMED_HTML_ENTITIES[String(named).toLowerCase()] ?? match;
  },
);

const normalizeReleaseNoteText = (raw) => {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return '';
  if (!HTML_TAG_HINT_RE.test(trimmed)) return trimmed;
  const converted = trimmed
    .replace(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, href, label) => {
      const cleanLabel = label.replace(/<[^>]+>/g, '').trim();
      return cleanLabel ? `[${cleanLabel}](${href})` : href;
    })
    .replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, (_, content) => `\`${content.replace(/<[^>]+>/g, '')}\``)
    .replace(/<(?:strong|b)\b[^>]*>([\s\S]*?)<\/(?:strong|b)>/gi, (_, content) => `**${content.replace(/<[^>]+>/g, '')}**`)
    .replace(/<(?:em|i)\b[^>]*>([\s\S]*?)<\/(?:em|i)>/gi, (_, content) => `*${content.replace(/<[^>]+>/g, '')}*`)
    .replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_, level, content) => (
      `\n\n${'#'.repeat(Number(level))} ${content.replace(/<[^>]+>/g, '').trim()}\n\n`
    ))
    .replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_, content) => (
      `\n- ${content.replace(/<[^>]+>/g, '').trim()}`
    ))
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|ul|ol|pre)>/gi, '\n\n')
    .replace(/<[^>]+>/g, '');
  return decodeHtmlEntities(converted)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
};

export const buildDesktopUpdateCheckResult = ({
  available,
  currentVersion,
  nextVersion,
  updateInfo,
  body,
  releaseUrl,
  manualInstallRequired,
}) => {
  const response = {
    available,
    currentVersion,
    version: available ? nextVersion : null,
    body: body || null,
    date: typeof updateInfo?.releaseDate === 'string' && updateInfo.releaseDate ? updateInfo.releaseDate : null,
  };
  if (available && releaseUrl) response.releaseUrl = releaseUrl;
  if (available && manualInstallRequired) response.installBlocked = 'manual-install';
  return response;
};

export const formatDesktopReleaseNotes = (releaseNotes) => {
  if (typeof releaseNotes === 'string') {
    return normalizeReleaseNoteText(releaseNotes) || null;
  }
  if (!Array.isArray(releaseNotes)) {
    return null;
  }
  const sections = [];
  for (const entry of releaseNotes) {
    if (!entry || typeof entry !== 'object') continue;
    const note = normalizeReleaseNoteText(entry.note);
    if (!note) continue;
    const version = typeof entry.version === 'string' ? entry.version.trim().replace(/^v/, '') : '';
    if (version && !/^#{1,3}\s+(?:\[)?v?/m.test(note)) {
      sections.push(`### v${version}\n\n${note}`);
    } else {
      sections.push(note);
    }
  }
  return sections.length > 0 ? sections.join('\n\n') : null;
};

const releaseNumbers = (version) => String(version ?? '').replace(/^v/, '').split('-')[0].split('.')
  .map((part) => Number.parseInt(part, 10) || 0);

export const isDowngrade = (nextVersion, currentVersion) => {
  const next = releaseNumbers(nextVersion);
  const current = releaseNumbers(currentVersion);
  for (let index = 0; index < 3; index += 1) {
    if ((next[index] || 0) !== (current[index] || 0)) return (next[index] || 0) < (current[index] || 0);
  }
  return false;
};

export const checkForDesktopUpdate = async ({ autoUpdater, currentVersion, pendingUpdate, missingFeedIsError = false }) => {
  let updateResult;
  try {
    updateResult = await autoUpdater.checkForUpdates();
  } catch (error) {
    if (isMissingUpdateFeedError(error) && !pendingUpdate && !missingFeedIsError) {
      return {
        available: false,
        updateInfo: null,
        updateResult: null,
        nextVersion: currentVersion,
        pendingUpdate: null,
      };
    }
    throw new Error(`Unable to check for updates (${describeCheckFailure(error)})`, { cause: error });
  }

  const updateInfo = updateResult?.updateInfo;
  const available = updateResult?.isUpdateAvailable === true
    && typeof updateInfo?.version === 'string'
    && updateInfo.version.length > 0;
  const nextVersion = available ? updateInfo.version : currentVersion;
  const downgrade = available && isDowngrade(nextVersion, currentVersion);
  const sameVersion = pendingUpdate?.version === nextVersion;
  return {
    available,
    updateInfo,
    updateResult,
    nextVersion,
    pendingUpdate: available
      ? {
          ...(sameVersion ? pendingUpdate : {}),
          version: nextVersion,
          electronUpdate: updateResult,
          downgrade,
        }
      : null,
  };
};

export const markDesktopUpdateDownloaded = (pendingUpdate, info) => {
  if (!pendingUpdate || pendingUpdate.version !== info?.version) return;
  pendingUpdate.downloaded = true;
  if (info.downloadedFile) pendingUpdate.downloadedFile = info.downloadedFile;
};

export const downloadPendingDesktopUpdate = async ({ autoUpdater, state }) => {
  const pendingUpdate = state.pendingUpdate;
  if (!pendingUpdate) throw new Error('No pending update');
  if (state.updateDownloadPromise) {
    if (state.updateDownloadVersion !== pendingUpdate.version) {
      throw new Error('Another update download is already in progress. Try again when it finishes.');
    }
    return state.updateDownloadPromise;
  }
  if (!pendingUpdate.electronUpdate) {
    throw new Error('Electron updater metadata is not available for this build');
  }
  if (pendingUpdate.downloaded) return;

  state.updateDownloadPromise = Promise.resolve(autoUpdater.downloadUpdate()).then((files) => {
    markDesktopUpdateDownloaded(state.pendingUpdate, {
      version: pendingUpdate.version,
      downloadedFile: files?.[0],
    });
  });
  state.updateDownloadVersion = pendingUpdate.version;
  try {
    await state.updateDownloadPromise;
  } finally {
    state.updateDownloadPromise = null;
    state.updateDownloadVersion = null;
  }
};
