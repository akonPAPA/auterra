// Device label and address fingerprint for the session registry.
// Deliberately coarse: enough to help a customer recognise a device, never fingerprinting-grade detail.
import { createHash } from 'node:crypto';

/** A short, stable, human-readable device label derived from the User-Agent. */
export function describeDevice(userAgent: string | null | undefined) {
  const ua = typeof userAgent === 'string' ? userAgent.slice(0, 400) : '';
  if (!ua) return 'Неизвестное устройство';

  const browser =
    /Edg\//.test(ua) ? 'Edge' :
    /OPR\/|Opera/.test(ua) ? 'Opera' :
    /YaBrowser/.test(ua) ? 'Яндекс.Браузер' :
    /Firefox\//.test(ua) ? 'Firefox' :
    /Chrome\//.test(ua) ? 'Chrome' :
    /Safari\//.test(ua) ? 'Safari' :
    'Браузер';

  const os =
    /Windows/.test(ua) ? 'Windows' :
    /Android/.test(ua) ? 'Android' :
    /iPhone|iPad|iPod/.test(ua) ? 'iOS' :
    /Mac OS X/.test(ua) ? 'macOS' :
    /Linux/.test(ua) ? 'Linux' :
    'неизвестная ОС';

  return `${browser} · ${os}`;
}

/** Salted hash of the client address: enough to spot a burst from one place, useless if the table leaks. */
export function clientFingerprint(address: string | null | undefined, salt: string | undefined = process.env.SESSION_SECRET) {
  if (!address || !salt) return '';
  const normalized = String(address).split(',')[0].trim().slice(0, 60);
  if (!normalized) return '';
  return createHash('sha256').update(`auterra-client:${salt}:${normalized}`).digest('hex').slice(0, 32);
}
