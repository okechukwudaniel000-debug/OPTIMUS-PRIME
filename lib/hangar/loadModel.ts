export interface ModelPartEntry {
  name: string;
  bytes: number;
}

export interface ModelChunkManifest {
  totalBytes: number;
  sha256?: string;
  parts: ModelPartEntry[];
}

export function assembleModelChunks(chunks: Uint8Array[], totalBytes: number): ArrayBuffer {
  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    if (offset + chunk.byteLength > totalBytes) {
      throw new Error(`Model chunk overflow (${offset + chunk.byteLength} > ${totalBytes})`);
    }
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  if (offset !== totalBytes) {
    throw new Error(`Incomplete model assembly (${offset} / ${totalBytes} bytes)`);
  }
  return combined.buffer;
}

async function fetchPartWithProgress(
  url: string,
  expectedBytes: number,
  onDeltaBytes: (delta: number) => void,
  signal?: AbortSignal
): Promise<Uint8Array> {
  const resp = await fetch(url, { signal });
  if (!resp.ok) {
    throw new Error(`Model chunk ${url} failed (HTTP ${resp.status})`);
  }

  if (!resp.body) {
    const ab = await resp.arrayBuffer();
    const arr = new Uint8Array(ab);
    onDeltaBytes(arr.byteLength);
    return arr;
  }

  const reader = resp.body.getReader();
  const partOut = new Uint8Array(expectedBytes);
  let partOffset = 0;
  const overflowChunks: Uint8Array[] = [];

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value || value.byteLength === 0) continue;

    onDeltaBytes(value.byteLength);
    if (partOffset + value.byteLength <= partOut.byteLength) {
      partOut.set(value, partOffset);
      partOffset += value.byteLength;
    } else {
      overflowChunks.push(value);
    }
  }

  if (overflowChunks.length === 0 && partOffset === expectedBytes) {
    return partOut;
  }

  const totalExtra = overflowChunks.reduce((sum, c) => sum + c.byteLength, 0);
  const exact = new Uint8Array(partOffset + totalExtra);
  exact.set(partOut.subarray(0, partOffset), 0);
  let pos = partOffset;
  for (const extra of overflowChunks) {
    exact.set(extra, pos);
    pos += extra.byteLength;
  }
  return exact;
}

export async function loadChunkedGlbBuffer(
  manifestUrl: string,
  baseUrl: string,
  onProgress?: (loadedBytes: number, totalBytes: number) => void,
  signal?: AbortSignal
): Promise<ArrayBuffer> {
  const manifestResp = await fetch(manifestUrl, { signal });
  if (!manifestResp.ok) {
    throw new Error(`Model manifest failed (HTTP ${manifestResp.status})`);
  }
  const manifest = (await manifestResp.json()) as ModelChunkManifest;
  if (!Array.isArray(manifest.parts) || manifest.parts.length === 0 || manifest.totalBytes <= 0) {
    throw new Error('Invalid model chunk manifest');
  }

  let loadedBytes = 0;
  const chunkResults = new Array<Uint8Array>(manifest.parts.length);
  let nextIdx = 0;
  const concurrency = Math.min(3, manifest.parts.length);

  const worker = async () => {
    while (nextIdx < manifest.parts.length) {
      const idx = nextIdx++;
      const part = manifest.parts[idx];
      const url = `${baseUrl}${part.name}`;
      chunkResults[idx] = await fetchPartWithProgress(
        url,
        part.bytes,
        (delta) => {
          loadedBytes += delta;
          onProgress?.(Math.min(loadedBytes, manifest.totalBytes), manifest.totalBytes);
        },
        signal
      );
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  return assembleModelChunks(chunkResults, manifest.totalBytes);
}
