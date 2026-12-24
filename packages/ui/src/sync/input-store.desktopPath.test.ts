import { afterAll, expect, mock, spyOn, test } from 'bun:test';
import { strToU8, zipSync } from 'fflate';
import { attachmentBasename, attachmentWireName } from '@/lib/attachmentIdentity';

let decodeHeic = async (): Promise<Blob> => new Blob(['jpeg-data'], { type: 'image/jpeg' });

mock.module('heic2any', () => ({
  default: async () => decodeHeic(),
}));

/**
 * A dropped file's on-disk path reaches the attachment, so the model is handed
 * the file's location instead of a bare basename. This lives in its own file:
 * it installs the desktop globals the intake gate reads, which would leak into
 * the store's other cases if they shared a process.
 */

// The store installs its `onload` as a closure over the reader, never as a
// `this`-bound handler, so the stub only needs the no-argument shape.
class ImmediateFileReader {
  result: string | ArrayBuffer | null = null;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  error: DOMException | null = null;
  async readAsDataURL(file: Blob) {
    this.result = `data:${file.type};base64,${Buffer.from(await file.arrayBuffer()).toString('base64')}`;
    this.onload?.();
  }
}

const origin = 'http://127.0.0.1:3901';
const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
const previousFileReader = Object.getOwnPropertyDescriptor(globalThis, 'FileReader');

Object.defineProperty(globalThis, 'window', {
  configurable: true,
  writable: true,
  value: {
    // The the host client the store imports subscribes to runtime switches.
    addEventListener: () => {},
    removeEventListener: () => {},
    __PIALO_ELECTRON__: { runtime: 'electron' },
    __PIALO_LOCAL_ORIGIN__: origin,
    __PIALO_API_BASE_URL__: origin,
    __PIALO_DESKTOP__: {
      invoke: async () => null,
      // Stands in for Electron's `webUtils.getPathForFile`.
      pathForFile: (file: File) => `/Users/me/Documents/${file.name}`,
    },
  },
});
Object.defineProperty(globalThis, 'FileReader', { configurable: true, writable: true, value: ImmediateFileReader });

afterAll(() => {
  if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
  else Reflect.deleteProperty(globalThis, 'window');
  if (previousFileReader) Object.defineProperty(globalThis, 'FileReader', previousFileReader);
  else Reflect.deleteProperty(globalThis, 'FileReader');
});

test('a desktop-dropped file carries its on-disk path while the chip label stays the basename', async () => {
  const { useInputStore } = await import('./input-store');

  const attached = await useInputStore.getState().addAttachedFile(
    new File(['hello'], 'report.txt', { type: 'text/plain' }),
  );

  expect(attached).toBe(true);
  const [file] = useInputStore.getState().attachedFiles;
  expect(file?.filename).toBe('report.txt');
  expect(file?.agentPath).toBe('/Users/me/Documents/report.txt');
});

for (const [label, name, bytes] of [
  ['over the inline limit', 'dump.log', 15 * 1024 * 1024],
  ['over the the host attachment limit', 'book.pdf', 25 * 1024 * 1024],
] as const) {
  test(`a desktop file ${label} goes as a note naming its path, never as its bytes`, async () => {
    const { useInputStore } = await import('./input-store');
    const store = useInputStore.getState();
    store.clearAttachedFiles();

    expect(await store.addAttachedFile(new File([new Uint8Array(bytes)], name))).toBe(true);

    const [file] = useInputStore.getState().attachedFiles;
    expect(file?.filename).toBe(name);
    expect(file?.size).toBe(bytes);
    expect(file?.agentPath).toBe(`/Users/me/Documents/${name}`);
    expect(file?.dataUrl.startsWith('data:text/plain;')).toBe(true);
    expect(await file?.file?.text()).toContain(`/Users/me/Documents/${name}`);
  });
}

test('a small desktop PDF sends its original path as text and keeps its citation label', async () => {
  const { useInputStore } = await import('./input-store');
  const { promptFileInput, optimisticPromptParts } = await import('./session-prompt-parts');
  const { decodeDataUrlText, resolveAttachmentOpenTarget } = await import('@/lib/messages/attachmentPreview');
  const { renameFileForAttachmentCitation } = await import('@/components/chat/attachmentCitations');
  const store = useInputStore.getState();
  const original = new File(['%PDF-1.7'], '方案 A.pdf', { type: 'application/pdf' });
  for (const label of ['方案 A.pdf', '方案 A-2.pdf']) {
    store.clearAttachedFiles();
    const file = renameFileForAttachmentCitation(original, label);
    expect(await store.addAttachedFile(file, undefined, undefined, original)).toBe(true);
    const [attached] = useInputStore.getState().attachedFiles;
    expect(attached.filename).toBe(label);
    const input = promptFileInput(attached);
    expect(input.mime).toBe('text/plain');
    expect(input.filename).toBe(label);
    const path = '/Users/me/Documents/方案 A.pdf';
    const note = decodeDataUrlText(input.url);
    expect(note).toContain(path);
    expect(note).not.toContain('%PDF');
    const files = optimisticPromptParts('session', 'message', '[' + label + ']', [input]).filter((part) => part.type === 'file');
    expect(resolveAttachmentOpenTarget(files[0], files)).toEqual({ kind: 'file', path });
  }
});

test('a desktop connected to a remote host prepares a PDF without exposing the local path', async () => {
  const { useInputStore } = await import('./input-store');
  const store = useInputStore.getState();
  store.clearAttachedFiles();
  Reflect.set(window, '__PIALO_API_BASE_URL__', 'https://remote.example');
  try {
    expect(await store.addAttachedFile(new File(['%PDF-1.7'], 'report.pdf', { type: 'application/pdf' }))).toBe(true);
    const [file] = useInputStore.getState().attachedFiles;
    expect(file.agentPath).toBeUndefined();
    expect(file.mimeType).toBe('application/pdf');
    expect(file.dataUrl).toBe('data:application/pdf;base64,' + btoa('%PDF-1.7'));
  } finally {
    Reflect.set(window, '__PIALO_API_BASE_URL__', origin);
  }
});

test('a desktop reference survives prompt history and stops an @-mention of its path', async () => {
  const { useInputStore } = await import('./input-store');
  const { createInputHistorySubmission } = await import('@/stores/useInputHistoryStore');
  const { mapInputHistoryEntriesToValues } = await import('@/components/chat/inputHistory');
  const { isMentionAlreadyAttached } = await import('@/components/chat/composer/attachments/inlineMentionAttachments');
  const store = useInputStore.getState();
  store.clearAttachedFiles();
  await store.addAttachedFile(new File([new Uint8Array(15 * 1024 * 1024)], 'dump.log'));
  const attachments = useInputStore.getState().attachedFiles;

  const entry = { ...createInputHistorySubmission('text', attachments), submittedAt: 1 };
  const [restored] = mapInputHistoryEntriesToValues([entry])[0].attachments;

  expect(restored?.dataUrl).toBe(attachments[0]?.dataUrl);
  expect(attachmentWireName(restored)).toBe('/Users/me/Documents/dump.log');
  const mention = { serverPath: '/Users/me/Documents/dump.log', filename: 'dump.log' };
  expect(isMentionAlreadyAttached(mention, attachments)).toBe(true);
  expect(isMentionAlreadyAttached(mention, [restored])).toBe(true);
});

test('a desktop file of a type the prompt cannot carry goes as a note naming its path', async () => {
  const { useInputStore } = await import('./input-store');
  const store = useInputStore.getState();
  store.clearAttachedFiles();

  const zip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]);
  expect(await store.addAttachedFile(new File([zip], 'book.epub'))).toBe(true);

  const [file] = useInputStore.getState().attachedFiles;
  expect(file?.agentPath).toBe('/Users/me/Documents/book.epub');
  expect(await file?.file?.text()).toContain('/Users/me/Documents/book.epub');
});

test('a desktop reference is dropped when the draft is cleared while it is prepared', async () => {
  const { useInputStore } = await import('./input-store');
  const store = useInputStore.getState();
  store.clearAttachedFiles();

  const adding = store.addAttachedFile(new File([new Uint8Array(15 * 1024 * 1024)], 'dump.log'));
  store.clearAttachedFiles();

  expect(await adding).toBe(false);
  expect(useInputStore.getState().attachedFiles).toEqual([]);
});

for (const name of ['capture.har', 'analysis.ipynb']) {
  test(`a large ${name} is refused: a path would hand over what intake removes`, async () => {
    const { useInputStore } = await import('./input-store');
    const store = useInputStore.getState();
    store.clearAttachedFiles();

    await expect(store.addAttachedFile(new File([new Uint8Array(15 * 1024 * 1024)], name))).rejects.toThrow(name);
    expect(useInputStore.getState().attachedFiles).toEqual([]);
  });
}

for (const [wireName, basename] of [
  ['/Users/me/Documents/report.txt', 'report.txt'],
  ['C:\\Users\\me\\report.txt', 'report.txt'],
  ['/Users/me/Documents/photo.heic', 'photo.heic'],
  ['weird\\name.txt', 'weird\\name.txt'],
  ['report.txt', 'report.txt'],
]) {
  test(`restoring ${wireName} keeps its citation name and resend identity`, async () => {
    const { useInputStore } = await import('./input-store');
    const { findAttachmentCitationRanges } = await import('@/components/chat/attachmentCitations');
    const store = useInputStore.getState();
    store.clearAttachedFiles();
    store.addRestoredAttachment({ url: 'data:text/plain;base64,aGVsbG8=', mimeType: 'text/plain', filename: wireName });

    const [restored] = useInputStore.getState().attachedFiles;
    expect(restored.filename).toBe(basename);
    expect(restored.file?.name).toBe(basename);
    expect(attachmentWireName(restored)).toBe(wireName);
    expect(findAttachmentCitationRanges(`[${basename}]`, [restored.filename])).toHaveLength(1);
  });
}

test('a content-transformed attachment does not carry the path to the unsanitized original', async () => {
  const { useInputStore } = await import('./input-store');
  useInputStore.getState().clearAttachedFiles();

  const har = JSON.stringify({ log: { entries: [{ request: { headers: [{ name: 'authorization', value: 'Bearer secret' }] } }] } });
  const attached = await useInputStore.getState().addAttachedFile(
    new File([har], 'capture.har', { type: 'application/json' }),
  );

  expect(attached).toBe(true);
  const [file] = useInputStore.getState().attachedFiles;
  expect(file?.filename).toBe('capture.har');
  expect(file?.agentPath).toBeUndefined();
  expect(await file?.file?.text()).not.toContain('Bearer secret');
});

test('only the extracted document text carries the original path', async () => {
  const { prepareLocalAttachments } = await import('./input-store');
  const file = new File([zipSync({
    'word/document.xml': strToU8('<w:document xmlns:w="w" xmlns:a="a" xmlns:r="r"><w:body><w:p><w:r><w:t>Report</w:t></w:r></w:p><w:p><a:blip r:embed="image"/></w:p></w:body></w:document>'),
    'word/_rels/document.xml.rels': strToU8('<Relationships><Relationship Id="image" Target="media/chart.png" Type="image"/></Relationships>'),
    'word/media/chart.png': new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  })], 'report.docx');

  const attached = await prepareLocalAttachments(file);

  expect(attached).toHaveLength(2);
  expect(attached?.[0]?.agentPath).toBe('/Users/me/Documents/report.docx');
  expect(await attached?.[0]?.file?.text()).toContain('[report-image-1.png]');
  expect(attached?.[1]?.filename).toBe('report-image-1.png');
  expect(attached?.[1]?.agentPath).toBeUndefined();
});

test('notebooks with omitted outputs do not carry the original path', async () => {
  const { prepareLocalAttachments } = await import('./input-store');
  const notebook = { cells: [{ cell_type: 'code', source: ['print(1)'], outputs: [
    { data: { 'image/png': 'binary-output' } },
  ] }] };
  const attached = await prepareLocalAttachments(new File([JSON.stringify(notebook)], 'analysis.IPYNB'));

  expect(attached).toHaveLength(1);
  expect(attached?.[0]?.agentPath).toBeUndefined();
  expect(await attached?.[0]?.file?.text()).not.toContain('binary-output');
});

for (const extension of ['heic', 'heif']) {
  test(`converted ${extension} keeps the original path and matching citation name`, async () => {
    const { prepareLocalAttachments } = await import('./input-store');
    const attached = await prepareLocalAttachments(new File(['heic-data'], `photo.${extension}`, { type: `image/${extension}` }));
    const file = attached?.[0];

    expect(file).toBeDefined();
    expect(file?.mimeType).toBe('image/jpeg');
    expect(await file?.file?.text()).toBe('jpeg-data');
    expect(file?.agentPath).toBe(`/Users/me/Documents/photo.${extension}`);
    expect(file?.filename).toBe(`photo.${extension}`);
    if (file) expect(attachmentBasename(attachmentWireName(file))).toBe(file.filename);
  });
}

test('a HEIC the decoder cannot read still goes as a note naming its path on desktop', async () => {
  const { useInputStore } = await import('./input-store');
  const { piClient } = await import('@/lib/pi/client');
  const write = spyOn(piClient, 'writeHostTempFiles');
  useInputStore.getState().clearAttachedFiles();
  decodeHeic = async () => {
    throw new Error('ERR_LIBHEIF format not supported');
  };
  try {
    // The documented desktop fallback: a file the client cannot prepare goes
    // as a note naming its path on the shared disk, so the agent can convert
    // it with its own tools.
    expect(
      await useInputStore.getState().addAttachedFile(new File(['heic-data'], 'IMG_4015.heic', { type: 'image/heic' })),
    ).toBe(true);
    const [file] = useInputStore.getState().attachedFiles;
    expect(file?.mimeType).toBe('text/plain');
    expect(file?.filename).toBe('IMG_4015.heic');
    expect(await file?.file?.text()).toContain('/Users/me/Documents/IMG_4015.heic');
    // The file is already on the shared disk, so nothing is copied.
    expect(write).not.toHaveBeenCalled();
  } finally {
    write.mockRestore();
    decodeHeic = async () => new Blob(['jpeg-data'], { type: 'image/jpeg' });
  }
});

test('each of two attaches running at once is told its own file', async () => {
  const { useInputStore } = await import('./input-store');
  const store = useInputStore.getState();
  store.clearAttachedFiles();
  const landed: Record<string, string | undefined> = {};

  await Promise.all(['first.txt', 'second.txt'].map((name) => store.addAttachedFile(
    new File([name], name, { type: 'text/plain' }),
    undefined,
    ([file]) => { landed[name] = file?.filename; },
  )));

  expect(landed).toEqual({ 'first.txt': 'first.txt', 'second.txt': 'second.txt' });
});

test('desktop-local audio and video attach as path references while remote desktop keeps inline bytes', async () => {
  const { useInputStore } = await import('./input-store');
  const { isPathNoteDataUrl } = await import('./attachment-files');
  const store = useInputStore.getState();
  for (const [name, type] of [['beeps.wav', 'audio/wav'], ['clip.mp4', 'video/mp4']] as const) {
    store.clearAttachedFiles();
    expect(await store.addAttachedFile(new File([new Uint8Array([0, 1, 2, 3])], name, { type }))).toBe(true);
    const [local] = useInputStore.getState().attachedFiles;
    expect(local?.mimeType).toBe('text/plain');
    expect(local?.agentPath).toBe(`/Users/me/Documents/${name}`);
    expect(local?.serverPath).toBe(`/Users/me/Documents/${name}`);
    expect(isPathNoteDataUrl(local?.dataUrl ?? '')).toBe(true);
    expect(await local?.file.text()).toContain(`/Users/me/Documents/${name}`);
  }
  Reflect.set(window, '__PIALO_API_BASE_URL__', 'https://remote.example');
  try {
    store.clearAttachedFiles();
    expect(await store.addAttachedFile(new File([new Uint8Array([0x52, 0x49, 0x46, 0x46])], 'beeps.wav', { type: 'audio/wav' }))).toBe(true);
    const [remote] = useInputStore.getState().attachedFiles;
    expect(remote?.agentPath ?? null).toBeNull();
    expect(remote?.mimeType).toBe('audio/wav');
    expect(remote?.dataUrl.startsWith('data:audio/wav;base64,')).toBe(true);
  } finally {
    Reflect.set(window, '__PIALO_API_BASE_URL__', origin);
  }
});
