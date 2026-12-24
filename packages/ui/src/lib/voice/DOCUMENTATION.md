# Read-aloud playback

## Ownership

`useMessageTTS` coordinates message readings and the provider hooks synthesize and play audio. `useAutoReadAloud` decides which completed reply may start automatically. `activeReading` owns replacement and stop controls shared by manual and automatic readings.

## Invariants

- In Capacitor mobile, automatic readings require a visible document and a confirmed active app. Replies skipped in the background are consumed locally without taking a cross-window claim. Web, desktop, VS Code, and hosted mobile allow automatic readings in the background.
- A native mobile background transition invalidates a pending automatic start even if the user returns before preparation completes. Session changes, replacement, and disabling automation also invalidate pending starts on every runtime.
- Providers call `beforePlayback` after asynchronous preparation and before scheduling audible audio. Once the first chunk starts, foreground changes do not prevent subsequent chunks.
- Manual readings do not require foreground eligibility. A replaced reading must never begin late.
- On desktop Linux, browser speech rejects an empty voice list after voice discovery, before taking playback ownership. Callers finish the reading on rejection so a missing speech-dispatcher backend cannot leave it marked as playing. Other platforms, Android included, go on to speak with the default voice, because an empty list there does not prove synthesis is unavailable.
- Android WebViews can report a Linux platform. Desktop Linux detection excludes Android so its empty voice list does not prevent default-voice playback.
- Only 1 reading is active across the app. Whole-message, mobile action-sheet, and selection controls for the same message share a key, so each can show and stop the reading regardless of which control starts it. Completion of a replaced or stopped reading cannot clear its successor.
- Conversation mode requires an explicit microphone start. Enabling it only permits listening to resume after speech; playback pauses recognition to prevent the microphone from transcribing synthesized speech.

## Decisions

### Why eligibility is checked at playback

Claims, summarization, voice discovery, and synthesis can finish after the app backgrounds. Checking only when a reply arrives permits a delayed background start on native mobile. Native app lifecycle is needed because document visibility alone is not dependable in every WebView. Background eligibility is restricted only in the native mobile shell so web and desktop users can keep listening while working elsewhere.

### Why recognition starts directly and not after a permission preflight

Recognition starts synchronously in the user gesture path to preserve mobile Safari's permission eligibility. Embedded runtimes can omit `mediaDevices` or reject a `getUserMedia` preflight while recognition can still request permission itself; explicit permission preparation remains separate, and resume assumes permission is already granted.

### Why audio unlock uses a gesture and not a playback retry

Audio context resume and explicit unlock run from a user gesture to satisfy browser autoplay restrictions. Unlock plays silent audio and speaks a silent mobile utterance so later synthesis can proceed; synthesis also leaves 50 ms after context resume for audio readiness.

### Why sanitization preserves inline words and not code blocks

Sanitization supplies speakable text when server summarization is skipped. Fenced code is unreadable aloud, but inline code often contains meaningful words such as a branch name. Absolute paths are removed while interword slashes in names such as `iOS/Android` and `origin/main` remain speech after pronunciation normalization runs, so dates like `18/12/2026` are normalized before slash replacement.

### Why Chinese pronunciation keeps Latin acronyms

`pronunciation/` normalizes numbers, dates, versions, units, and technical terms after markup and fenced code are stripped, so stripped code never steers language detection. Chinese rules replace only terms with common Chinese names (`Android`, `RAM`) and leave uppercase Latin acronyms (`API`, `TTS`, `HTTP`, `SQL`, `MCP`) untouched so mixed Chinese/English engines read them in English.

### Why per-language voice preferences stay device-scoped and auto-only

`languageVoices.ts` persists independent `local` and `say` arrays under `pialo.languageVoices.v1`. Changing the default voice leaves per-language overrides intact, and removing a language restores automatic matching. Only requests with `language: 'auto'` carry `languageVoices`, so manual previews in Settings always play the exact voice clicked.

### Why speech turns stream past 30 seconds and retain failed audio

`speechTurns.ts` segments 16 kHz / 32 ms frames (2 s initial lead buffer, 14-frame subsequent lead, 3-frame onset at 0.65, 0.38 continuation, 3 s end-of-turn silence) and flushes 1 s chunks after 30 s so long utterances never hit a five-minute cap. `finish()` drains trailing audio idempotently. `resemblesPlayback` filters speaker bleed and punctuation-only transcripts, `conversationVocabulary` extracts up to 12 recent words for optional local hotword hints, and `createPendingTurnQueue` caps queued turns at 4 while preserving failed audio for explicit retry or discard.

### Why hands-free conversation isolates capture generations and strips approval payloads

`speech.worker.ts` runs Silero v5.1.2 ONNX off the main thread (`onnxruntime-web/wasm`, 1 thread, 64-sample context + 512-sample frame) and flushes padded tail audio on `'finish'`. `conversation.ts` binds every capture run to an explicit generation counter invalidated on `pause()`, `end()`, `visibilitychange` (hidden), `pagehide`, and runtime endpoint changes so late transcripts never write into a newer session or draft. `ConversationSpeech` silences history on entry and only emits finalized assistant text parts (skipping tool output and thinking). `useConversationRequests` releases the microphone before speaking blocking requests and passes only localized action phrases for permissions and approval dialogs, never command arguments, file paths, or `toolInput`. `conversationAudio.ts` routes exclusively through Pialo endpoints (`/api/dictation/tts/speak`, `/api/tts/say/speak`, `/api/tts/speak`, or browser speech) under `activeReading` single ownership.

### Why speech keeps line boundaries and not flattened whitespace

Headings and list items need their line breaks because TTS chunking uses them as hard boundaries. Lines ending in a letter or digit also receive a period because browser synthesis and macOS `say` can treat a bare newline as a space and run adjacent items together.
