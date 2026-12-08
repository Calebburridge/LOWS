import { useEffect, useState } from 'react';
import { getStorage } from '../platform/storage';

const cache = new Map<string, string>();

/** Resolve a blob id to an <Image> URI (file:// on iOS, data: on Windows). */
export function useBlobUri(id: string | undefined | null): string | null {
  const [uri, setUri] = useState<string | null>(id ? (cache.get(id) ?? null) : null);
  useEffect(() => {
    let alive = true;
    if (!id) {
      setUri(null);
      return;
    }
    const c = cache.get(id);
    if (c) {
      setUri(c);
      return;
    }
    getStorage()
      .blobUri(id)
      .then((u) => {
        if (u) cache.set(id, u);
        if (alive) setUri(u);
      })
      .catch(() => alive && setUri(null));
    return () => {
      alive = false;
    };
  }, [id]);
  return uri;
}

export function invalidateBlob(id: string) {
  cache.delete(id);
}
