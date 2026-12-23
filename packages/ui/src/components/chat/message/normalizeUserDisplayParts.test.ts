import { describe, expect, test } from 'bun:test';
import type { Part } from '@/lib/pi/model';
import { PATH_NOTE_MEDIA_TYPE, savedFileNoteText } from '@/sync/attachment-files';
import { normalizeUserDisplayParts } from './normalizeUserDisplayParts';

const file = (id: string, mime: string, filename: string, url: string): Part => ({
  id, sessionID: 'ses_1', messageID: 'msg_1', type: 'file', mime, filename, url,
});

describe('normalizeUserDisplayParts', () => {
  test('hides a saved-copy note when the same message carries that file and keeps standalone or plain text files', () => {
    const note = (detail: string) => (
      `data:${PATH_NOTE_MEDIA_TYPE};base64,${btoa(savedFileNoteText('beeps.wav', '/tmp/pialo/a/beeps.wav', detail))}`
    );
    const audio = file('prt_audio', 'audio/wav', 'beeps.wav', `data:audio/wav;base64,${btoa('RIFF')}`);
    const copy = file('prt_copy', 'text/plain', 'beeps.wav', note('The same file is attached to this message.'));
    const pathOnly = file('prt_path', 'text/plain', 'beeps.wav', note('The model cannot read this attachment directly.'));
    const otherText = file('prt_text', 'text/plain', 'beeps.wav', `data:text/plain;base64,${btoa('plain text')}`);

    expect(normalizeUserDisplayParts([audio, copy])).toEqual([audio]);
    expect(normalizeUserDisplayParts([pathOnly])).toEqual([pathOnly]);
    expect(normalizeUserDisplayParts([audio, otherText])).toEqual([audio, otherText]);
    expect(normalizeUserDisplayParts([otherText, copy])).toEqual([otherText]);
  });

  test('hides a legacy plain text saved-copy note next to a carried file', () => {
    const legacyCopy = file(
      'prt_copy',
      'text/plain',
      'beeps.wav',
      `data:text/plain;base64,${btoa(savedFileNoteText('beeps.wav', '/tmp/clips/beeps.wav', 'The same file is attached to this message.'))}`,
    );
    const mentioned = file('prt_mention', 'text/plain', '/tmp/clips/beeps.wav', 'file:///tmp/clips/beeps.wav');
    expect(normalizeUserDisplayParts([mentioned, legacyCopy])).toEqual([mentioned]);
  });
});
