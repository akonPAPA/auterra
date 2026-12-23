'use client';
// Record a short voice note in the browser; the audio leaves the device only together with the submitted request.
import { useEffect, useRef, useState } from 'react';
import { Mic, Square, Trash2, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';

export type VoiceNote = { blob: Blob; url: string; duration_ms: number };

const MAX_MS = 120_000;
const MIN_MS = 500;
const MAX_BYTES = 2 * 1024 * 1024;
// Chrome/Firefox record Opus in WebM or Ogg; Safari only offers MP4/AAC.
const MIME_CANDIDATES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];

/** Format milliseconds as m:ss. */
function clock(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** Encode the recording for the JSON request body. */
export async function voicePayload(note: VoiceNote) {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Не удалось прочитать запись'));
    reader.readAsDataURL(note.blob);
  });
  return { duration_ms: Math.round(note.duration_ms), data: dataUrl.slice(dataUrl.indexOf(',') + 1) };
}

/** Microphone capture with a 2-minute cap, preview playback and re-recording. */
export function VoiceRecorder({ value, onChange, disabled = false }: { value: VoiceNote | null; onChange: (note: VoiceNote | null) => void; disabled?: boolean }) {
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState('');
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const startedAt = useRef(0);
  const latest = useRef(value);
  latest.current = value;

  /** Release the microphone so the browser's recording indicator turns off. */
  function releaseMicrophone() {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
  }

  useEffect(() => () => {
    if (recorder.current?.state === 'recording') recorder.current.stop();
    releaseMicrophone();
    if (latest.current) URL.revokeObjectURL(latest.current.url);
  }, []);

  /** Replace the current note and free the previous preview URL. */
  function replace(note: VoiceNote | null) {
    if (latest.current) URL.revokeObjectURL(latest.current.url);
    onChange(note);
  }

  async function start() {
    setError('');
    // Browsers expose the microphone only on HTTPS (or localhost); plain HTTP looks like a missing feature.
    if (!window.isSecureContext) {
      setError('Запись голоса работает только на защищённом адресе сайта (https). Опишите деталь текстом.');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Этот браузер не умеет записывать звук. Опишите деталь текстом.');
      return;
    }
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (e) {
      const name = (e as DOMException).name;
      setError(name === 'NotAllowedError' || name === 'SecurityError' ? 'Нет доступа к микрофону. Разрешите его в настройках браузера для этого сайта.' : 'Микрофон не найден или занят другой программой.');
      return;
    }
    const mimeType = MIME_CANDIDATES.find((type) => MediaRecorder.isTypeSupported(type));
    const media = new MediaRecorder(stream.current, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 32_000 });
    const chunks: Blob[] = [];
    media.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
    media.onstop = () => {
      const duration = Math.min(Date.now() - startedAt.current, MAX_MS);
      releaseMicrophone();
      setRecording(false);
      const blob = new Blob(chunks, { type: media.mimeType || mimeType || 'audio/webm' });
      if (duration < MIN_MS || !blob.size) { setError('Запись получилась слишком короткой. Попробуйте ещё раз.'); return; }
      if (blob.size > MAX_BYTES) { setError('Запись слишком большая. Сократите её до 2 минут.'); return; }
      replace({ blob, url: URL.createObjectURL(blob), duration_ms: duration });
    };
    recorder.current = media;
    startedAt.current = Date.now();
    setElapsed(0);
    setRecording(true);
    media.start(1000);
    timer.current = setInterval(() => {
      const ms = Date.now() - startedAt.current;
      setElapsed(ms);
      if (ms >= MAX_MS && media.state === 'recording') media.stop();
    }, 250);
  }

  function stop() {
    if (recorder.current?.state === 'recording') recorder.current.stop();
  }

  return <div className="voice-recorder">
    {recording ? <div className="voice-recorder-live" role="status" aria-live="polite">
      <span className="voice-recorder-dot" aria-hidden="true" />
      <span>Идёт запись {clock(elapsed)} / {clock(MAX_MS)}</span>
      <Button type="button" size="sm" variant="destructive" onClick={stop}><Square data-icon="inline-start" />Остановить</Button>
    </div> : value ? <div className="voice-recorder-preview">
      <audio controls src={value.url} aria-label={`Ваше голосовое сообщение, ${clock(value.duration_ms)}`} />
      <div className="voice-recorder-actions">
        <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={start}><RotateCcw data-icon="inline-start" />Перезаписать</Button>
        <Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={() => replace(null)}><Trash2 data-icon="inline-start" />Удалить</Button>
      </div>
    </div> : <Button type="button" variant="outline" disabled={disabled} onClick={start}><Mic data-icon="inline-start" />Записать голосовое</Button>}
    {error ? <p role="alert" className="voice-recorder-error">{error}</p> : null}
  </div>;
}
