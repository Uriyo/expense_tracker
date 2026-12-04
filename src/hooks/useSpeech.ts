import { useCallback, useEffect, useRef, useState } from 'react';

// The Web Speech API is not in TypeScript's DOM types; this is the part used here.
interface RecognitionAlternative {
  transcript: string;
}
interface RecognitionResult {
  isFinal: boolean;
  0: RecognitionAlternative;
}
interface RecognitionEvent {
  results: ArrayLike<RecognitionResult>;
}
interface RecognitionErrorEvent {
  error: string;
}
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: RecognitionEvent) => void) | null;
  onerror: ((event: RecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionCtor = new () => Recognition;

function getCtor(): RecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const ERRORS: Record<string, string> = {
  'not-allowed': 'The microphone is blocked. Allow it for this site in your browser settings, then tap the mic again.',
  'service-not-allowed': 'Voice input is switched off on this device. The microphone key on your keyboard still works.',
  'audio-capture': 'No microphone was found.',
  network: 'Voice input needs an internet connection.',
  'language-not-supported': 'That voice language is not available. Pick another in Settings.',
};

export interface Speech {
  supported: boolean;
  listening: boolean;
  error: string | null;
  /** Starts listening; `onText` receives the whole transcript so far, each time it grows. */
  start(onText: (transcript: string) => void): void;
  stop(): void;
}

export function useSpeech(lang: string): Speech {
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const recognition = useRef<Recognition | null>(null);
  const supported = getCtor() !== null;

  const stop = useCallback(() => {
    recognition.current?.stop();
  }, []);

  const start = useCallback(
    (onText: (transcript: string) => void) => {
      const Ctor = getCtor();
      if (!Ctor) return;
      recognition.current?.abort();
      setError(null);

      const rec = new Ctor();
      rec.lang = lang;
      rec.continuous = false;
      rec.interimResults = true;
      rec.maxAlternatives = 1;
      rec.onresult = (event) => {
        let transcript = '';
        for (let i = 0; i < event.results.length; i++) transcript += event.results[i][0].transcript;
        onText(transcript.trim());
      };
      rec.onerror = (event) => {
        // Silence and a deliberate stop are not worth a message.
        if (event.error !== 'no-speech' && event.error !== 'aborted') {
          setError(ERRORS[event.error] ?? 'Voice input stopped unexpectedly. Tap the mic to try again.');
        }
      };
      rec.onend = () => {
        if (recognition.current === rec) recognition.current = null;
        setListening(false);
      };

      recognition.current = rec;
      try {
        rec.start();
        setListening(true);
      } catch {
        recognition.current = null;
        setError('Voice input could not start. Tap the mic to try again.');
      }
    },
    [lang],
  );

  useEffect(() => () => recognition.current?.abort(), []);

  return { supported, listening, error, start, stop };
}
