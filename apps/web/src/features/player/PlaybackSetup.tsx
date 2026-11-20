import { NovaIcon } from '../../components/NovaIcon';
import { Captions, ChevronDown, Headphones, RotateCcw } from 'lucide-react';
import type { Detail, Playback, Resolution, TranscodeCodec } from '../../../../../packages/shared';
import { clock, duration } from '../../lib/format';
import { DownloadAction } from '../maintenance/MediaWork';
import { Art } from '../../components/ui';
import { audioTitle, language, qualityOptions, sourceLabel, videoNames, type PlayOptions } from './options';

export function PlaybackSetup({ item, manifest, options, change, position, start, compatible, chooseRemember, chooseSeries, diagnostic, chooseVersion }: {
  item: Detail; manifest: Playback; options: PlayOptions; change: (options: PlayOptions) => void;
  position: number; start: (position: number) => void; compatible: TranscodeCodec[]; chooseRemember: boolean; chooseSeries: boolean; diagnostic?: { forceConversion: boolean; setForceConversion: (value: boolean) => void }; chooseVersion: (id: string) => void;
}) {
  const info = sourceLabel(manifest.video, manifest.height, manifest.range);
  return <div className="player-state setup-state">
    <section className={'playback-setup' + (item.kind === 'episode' ? ' playback-setup-episode' : '')} aria-labelledby="setup-title">
      {item.kind === 'episode' && <Art src={item.artwork} kind="episode" className="setup-episode-art" eager />}
      <div className="setup-content">
      <header>
        {item.parent && <p className="setup-series">{item.parent.title}{item.episode !== null ? ' / T' + item.season + ' E' + item.episode : ''}</p>}
        <h1 id="setup-title">{item.title}</h1>
        <div className="setup-meta">{info && <span className="source-chip">{info}</span>}{item.duration && <span>{duration(item.duration)}</span>}</div>
      </header>
      <div className="setup-fields form-stack">
        {manifest.versions.length > 1 && <label>Versión disponible
          <select value={manifest.fileId} onChange={event => chooseVersion(event.target.value)}>
            {manifest.versions.map(file => <option key={file.id} value={file.id}>{file.name}</option>)}
          </select>
        </label>}
        <div className="form-columns">
          <label><span><Headphones size={16} /> Audio inicial</span>
            <select aria-label="Audio inicial" value={options.audio} disabled={!manifest.audio.length} onChange={event => change({ ...options, audio: Number(event.target.value) })}>
              {!manifest.audio.length && <option value={-1}>Sin pistas de audio</option>}
              {manifest.audio.map((track, index) => <option key={track.index} value={track.index}>{audioTitle(track, index)}</option>)}
            </select></label>
          <label><span><Captions size={16} /> Subtítulos iniciales</span>
            <select aria-label="Subtítulos iniciales" value={options.subtitle} onChange={event => change({ ...options, subtitle: Number(event.target.value) })}>
              <option value={-1}>Desactivados</option>
              {manifest.subtitles.map((track, index) => <option key={track.src} value={index}>{(track.label === track.language ? language(track.language) : track.label + ' · ' + language(track.language)) + (track.bitmap !== undefined ? ' · Imagen' : '')}</option>)}
            </select></label>
        </div>
        {manifest.video && <details className="playback-advanced">
          <summary>Opciones de vídeo <ChevronDown size={16} /></summary>
          <div className="form-columns">
            <label>Códec de salida
              <select aria-label="Códec de salida" value={options.codec} onChange={event => change({ ...options, codec: event.target.value as PlayOptions['codec'] })}>
                <option value="auto">Automático</option>
                {compatible.map(codec => <option key={codec} value={codec}>{videoNames[codec]}</option>)}
              </select></label>
            <label>Resolución máxima
              <select aria-label="Resolución máxima" value={options.maximum} onChange={event => change({ ...options, maximum: event.target.value === 'auto' ? 'auto' : Number(event.target.value) as Resolution })}>
                <option value="auto">Automática</option>
                {qualityOptions.filter(value => value <= manifest.maxResolution).map(value => <option key={value} value={value}>{value}p</option>)}
              </select></label>
          </div>
        </details>}
        {diagnostic && manifest.video && <label className="checkbox"><input type="checkbox" checked={diagnostic.forceConversion}
          onChange={event => diagnostic.setForceConversion(event.target.checked)} /> Forzar transcodificación</label>}
        {chooseSeries && <label className="checkbox"><input type="checkbox" checked={options.rememberSeries}
          onChange={event => change({ ...options, rememberSeries: event.target.checked })} /> Recordar pistas de esta serie</label>}
        {chooseRemember && (manifest.audio.length > 1 || manifest.subtitles.length > 0) && <label className="checkbox"><input type="checkbox" checked={options.remember}
          onChange={event => change({ ...options, remember: event.target.checked })} /> Recordar idiomas en este dispositivo</label>}
      </div>
      <div className="button-row">
        <button className="button primary" onClick={() => start(position)}><NovaIcon name="play" size={19} />{position > 3 ? 'Continuar viendo · ' + clock(position) : 'Empezar reproducción'}</button>
        {position > 3 && <button className="button secondary" onClick={() => start(0)}><RotateCcw size={16} /> Desde el principio</button>}
      </div>
      {!diagnostic && <DownloadAction manifest={manifest} options={options} mediaId={item.id} />}
      </div>
    </section>
  </div>;
}
