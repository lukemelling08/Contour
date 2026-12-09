import { FetchSource, FileSource, type RangeResponse, type Source } from 'pmtiles';
import { localArchiveUrl } from '../config';
import type { InstalledFile } from '../offline/types';
import { getFile, getMapDir } from '../offline/opfs';
import { swControlsPage } from '../offline/serviceWorker';

/**
 * PMTiles byte source that reads only from on-device storage.
 *
 * Normally byte ranges are requested from the service worker at /local-map/{id}.pmtiles,
 * which reads them from OPFS. If the page is not controlled by the service worker
 * (very first visit, or a hard reload, which bypasses service workers) the same OPFS
 * file is read directly. There is no network path in either case.
 */
export class LocalArchiveSource implements Source {
  private viaSw: FetchSource | null;
  private direct: Promise<FileSource> | null = null;

  private readonly url: string;

  constructor(private readonly file: InstalledFile) {
    this.url = localArchiveUrl(file.name);
    this.viaSw = swControlsPage() ? new FetchSource(this.url) : null;
  }

  /** "sw" or "opfs": which path is serving bytes (shown in the map-data panel). */
  get mode(): 'sw' | 'opfs' {
    return this.viaSw ? 'sw' : 'opfs';
  }

  getKey(): string {
    return this.url;
  }

  async getBytes(offset: number, length: number, signal?: AbortSignal, etag?: string): Promise<RangeResponse> {
    if (this.viaSw) {
      try {
        return await this.viaSw.getBytes(offset, length, signal, etag);
      } catch (e) {
        if (signal?.aborted) throw e;
        // Service worker unavailable or restarted mid-request: switch to direct reads.
        console.warn('Service worker archive read failed; reading OPFS directly', e);
        this.viaSw = null;
      }
    }
    return (await this.openDirect()).getBytes(offset, length);
  }

  private openDirect(): Promise<FileSource> {
    this.direct ??= (async () => {
      const dir = await getMapDir(false);
      const file = dir && (await getFile(dir, this.file.name));
      if (!file) throw new Error(`Map file ${this.file.name} is not on this device.`);
      return new FileSource(file);
    })();
    return this.direct;
  }
}
