import { Check, CircleAlert, Cpu, Gauge } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { TranscodeCodec, VideoPolicy, VideoSupport } from '../../../../../packages/shared';
import { Message } from '../../components/ui';
import { api, errorText } from '../../lib/api';
import { videoEngineLabel } from '../../lib/format';
import { qualityOptions, videoNames } from '../player/options';

type Diagnostic = { available: boolean; encoder: string | null; resolution: number };
export function Transcoding({ policy, support, save }: { policy: VideoPolicy; support: VideoSupport; save: (policy: VideoPolicy) => Promise<void> }) {
  const engineOptions = { videotoolbox: 'VideoToolbox', qsv: 'Intel Quick Sync', amf: 'AMD AMF' };
  const [checked, setChecked] = useState<Partial<Record<TranscodeCodec, Diagnostic>>>({});
  const [running, setRunning] = useState<TranscodeCodec>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  async function diagnose(codec: TranscodeCodec) {
    setRunning(codec);
    setError('');
    try {
      const result = await api<Diagnostic>('/api/admin/transcode/test', { method: 'POST', body: { codec } });
      setChecked(previous => ({ ...previous, [codec]: result }));
    } catch (error) { setError(errorText(error)); }
    finally { setRunning(undefined); }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await save({
        acceleration: form.get('acceleration') as VideoPolicy['acceleration'],
        maxResolution: Number(form.get('resolution')) as VideoPolicy['maxResolution'],
        maxBitrate: Number(form.get('bitrate')), softwareThreads: Number(form.get('threads')), throttleSeconds: form.has('buffer') ? Number(form.get('buffer')) : policy.throttleSeconds, hardwareDecode: form.has('decode'), adaptive: form.has('adaptive'),
        allowHevc: form.has('hevc'), allowAv1: form.has('av1')
      });
      setMessage('Ajustes de vídeo guardados.');
    } catch (error) { setError(errorText(error)); }
    finally { setBusy(false); }
  }

  return <section className="panel transcode-panel" aria-labelledby="transcode-heading">
    <div className="panel-heading"><h2 id="transcode-heading"><Gauge size={20} /> Reproducción y transcodificación</h2>
      {support.engines.filter(engine => Object.values(support.encoders).some(codec => codec.hardwareOptions.some(name => name.endsWith('_' + engine))))
        .map(engine => <span className="source-chip" key={engine}><Cpu size={14} /> {engineOptions[engine]}</span>)}</div>
    <form className="form-stack" onSubmit={submit}>
      <div className="form-columns video-config">
        <label>Aceleración
          <select name="acceleration" defaultValue={policy.acceleration}>
            <option value="auto">Automática</option>
            {support.engines.map(engine => <option value={engine} key={engine}>{engineOptions[engine]}</option>)}
            <option value="software">Solo software</option>
          </select></label>
        <label>Límite de resolución
          <select name="resolution" defaultValue={policy.maxResolution}>
            {qualityOptions.map(value => <option value={value} key={value}>{value}p{value === 2160 ? ' · 4K UHD' : ''}</option>)}
          </select></label>
        <label>Máximo de vídeo (Mb/s)<input name="bitrate" type="number" min={1} max={80} step="0.5" defaultValue={policy.maxBitrate} required /></label>
        <label>Hilos de vídeo por software
          <input name="threads" type="number" min={1} max={8} defaultValue={policy.softwareThreads} required />
          <small>Ajusta los hilos de los códecs de vídeo que usan la CPU.</small>
        </label>
      </div>
      {support.canThrottle && <label>Adelanto máximo de la conversión
        <select name="buffer" defaultValue={policy.throttleSeconds ?? 90}>
          <option value={0}>Sin pausa automática</option><option value={60}>1 minuto</option>
          <option value={90}>1 minuto y medio</option><option value={120}>2 minutos</option><option value={240}>4 minutos</option>
        </select>
        <small>Reduce el uso de CPU y disco si ya hay vídeo suficiente para seguir reproduciendo.</small>
      </label>}
      <div className="video-switches">
        <label className="checkbox"><input type="checkbox" name="decode" defaultChecked={policy.hardwareDecode} /> Intentar decodificación por hardware</label>
        <label className="checkbox"><input type="checkbox" name="adaptive" defaultChecked={policy.adaptive} /> Generar calidades adaptativas</label>
        <label className="checkbox"><input type="checkbox" name="hevc" defaultChecked={policy.allowHevc} /> Permitir salida HEVC</label>
        <label className="checkbox"><input type="checkbox" name="av1" defaultChecked={policy.allowAv1} /> Permitir salida AV1</label>
      </div>
      <div className="button-row"><button className="button primary" disabled={busy}>Guardar reproducción</button>
        {message && <span className="success-text" role="status"><Check size={17} /> {message}</span>}</div>
    </form>
    <div className="codec-grid" aria-label="Codificadores instalados">
      {(Object.entries(support.encoders) as [TranscodeCodec, VideoSupport['encoders'][TranscodeCodec]][]).map(([codec, encoder]) => <article className="codec-cell" key={codec}>
        <strong>{videoNames[codec]}</strong>
        <span>{[...encoder.hardwareOptions.map(videoEngineLabel), encoder.software].filter(Boolean).join(' · ') || 'Sin codificador'}</span>
        {encoder.hardware && <button className="button secondary compact" disabled={Boolean(running)} onClick={() => void diagnose(codec)}>
          {running === codec ? 'Probando…' : 'Probar ' + videoNames[codec] + ' a 2160p'}</button>}
        {checked[codec] && <span className={checked[codec].available ? 'success-text' : 'danger-text'} role="status">
          {checked[codec].available ? <><Check size={15} /> {videoEngineLabel(checked[codec].encoder)} · 4K confirmado</> : <><CircleAlert size={15} /> El hardware no inició</>}</span>}
      </article>)}
    </div>
    {error && <Message>{error}</Message>}
  </section>;
}
