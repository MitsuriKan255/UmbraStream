import { watch, type FSWatcher } from 'node:fs';
import { sep } from 'node:path';
import type { Context } from '../../context.js';
import { checkedRoot } from '../libraries/files.js';
import { libraryOptionPrefix, libraryOptions } from '../libraries/options.js';
import { format } from './probe.js';

export class FolderWatches {
  private active = new Map<string, FSWatcher>();
  private pending = new Map<string, NodeJS.Timeout>();
  private refreshWork: Promise<void> | undefined;
  private closed = false;

  constructor(private ctx: Context, private enqueue: (id: string) => Promise<unknown>) {}

  refresh() {
    if (this.closed) return;
    const refresh = (this.refreshWork ?? Promise.resolve()).then(() => this.sync()).catch(() => {
      console.error('UmbraStream: no se pudo actualizar la vigilancia de carpetas.');
    }).finally(() => { if (this.refreshWork === refresh) this.refreshWork = undefined; });
    this.refreshWork = refresh;
  }

  private async sync() {
    if (this.closed) return;
    const values = await this.ctx.db.setting.findMany({ where: { key: { startsWith: libraryOptionPrefix } } });
    const ids = values.filter(row => libraryOptions(row.value).watch).map(row => row.key.slice(libraryOptionPrefix.length));
    const roots = await this.ctx.db.libraryRoot.findMany({ where: { libraryId: { in: ids } } });
    if (this.closed) return;
    const keys = new Set(roots.map(root => root.id));
    for (const [key, watcher] of this.active) {
      if (!keys.has(key)) { watcher.close(); this.active.delete(key); }
    }
    for (const [id, timer] of this.pending) {
      if (!ids.includes(id)) { clearTimeout(timer); this.pending.delete(id); }
    }
    for (const root of roots) {
      if (this.active.has(root.id) || await checkedRoot(this.ctx, root.path).catch(() => null) !== root.path || this.closed) continue;
      try {
        const watcher = watch(root.path, { recursive: true, persistent: false }, (event, filename) => {
          if (filename && filename.split(sep).some(part => part.startsWith('.'))) return;
          if (!filename || event === 'rename' || format(filename) || /\.nfo$/i.test(filename)) this.changed(root.libraryId);
        });
        watcher.on('error', () => {
          watcher.close();
          if (this.active.get(root.id) === watcher) this.active.delete(root.id);
        });
        this.active.set(root.id, watcher);
      } catch { /* Scheduled scans cover volumes without recursive watching. */ }
    }
  }

  private changed(id: string) {
    if (this.closed) return;
    clearTimeout(this.pending.get(id));
    this.pending.set(id, setTimeout(() => {
      this.pending.delete(id);
      void this.submit(id).catch(() => {});
    }, 4000).unref());
  }

  private async submit(id: string) {
    if (this.closed) return;
    const [active, options] = await Promise.all([
      this.ctx.db.scanJob.findUnique({ where: { activeKey: id }, select: { id: true } }),
      this.ctx.db.setting.findUnique({ where: { key: libraryOptionPrefix + id } })
    ]);
    if (this.closed || !libraryOptions(options?.value).watch) return;
    if (active) this.changed(id);
    else await this.enqueue(id);
  }

  async close() {
    this.closed = true;
    for (const watcher of this.active.values()) watcher.close();
    for (const timer of this.pending.values()) clearTimeout(timer);
    this.active.clear();
    this.pending.clear();
    await this.refreshWork;
  }
}
