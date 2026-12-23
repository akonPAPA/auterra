'use client';
// Make tile mark: the logo from the manifest, falling back to a neutral monogram.
import { useState } from 'react';
import { markFileFor } from '@/lib/vehicle-marks';

/** Render the configured logo file, falling back to the monogram if the file is missing or fails to load. */
export function VehicleMark({ slug, monogram, name, size = 'md' }: { slug: string; monogram: string; name: string; size?: 'sm' | 'md' | 'lg' }) {
  const [failed, setFailed] = useState(false);
  const file = markFileFor(slug);
  const showFile = file && !failed;
  const kind = showFile ? (file.file.endsWith('.svg') ? ' has-file is-vector' : ' has-file is-raster') : '';

  return <span className={`vehicle-mark vehicle-mark-${size}${kind}`} aria-hidden="true">
    {showFile
      ? <img src={`/vehicle-marks/${file.file}`} alt="" width={file.width} height={file.height} loading="lazy" decoding="async" onError={() => setFailed(true)} />
      : <span className="vehicle-monogram">{monogram}</span>}
    <span className="sr-only">{name}</span>
  </span>;
}
