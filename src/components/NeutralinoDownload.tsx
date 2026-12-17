import { useState } from 'react';
import { Check, Download, MonitorDown, ShieldCheck } from 'lucide-react';
import { downloadEmbeddedNeutralinoExe, hasEmbeddedNeutralinoExe, neutralinoExeSize } from '../lib/neutralinoDownload';

export default function NeutralinoDownload() {
  const available = hasEmbeddedNeutralinoExe();
  const [state, setState] = useState<'idle' | 'working' | 'done' | 'error'>('idle');

  const download = () => {
    if (!available || state === 'working') return;
    setState('working');
    window.setTimeout(() => {
      try {
        downloadEmbeddedNeutralinoExe();
        setState('done');
        window.setTimeout(() => setState('idle'), 2400);
      } catch {
        setState('error');
      }
    }, 30);
  };

  if (!available) {
    return (
      <div className="neutralino-download neutralino-download--pending">
        <MonitorDown size={20} />
        <div><strong>Компактная Desktop‑версия Neutralino</strong><span>EXE появится здесь после команды <code>build-neutralino.cmd</code></span></div>
        <span className="neutralino-download__badge">WebView2</span>
      </div>
    );
  }

  return (
    <div className="neutralino-download">
      <div className="neutralino-download__icon"><MonitorDown size={22} /></div>
      <div className="neutralino-download__copy">
        <strong>UBI Forge Compact · Windows x64</strong>
        <span>Neutralino + системный WebView2 · один автономный EXE · {neutralinoExeSize()}</span>
        <small><ShieldCheck size={11} /> EXE встроен в bundle — скачивание через Blob, без сети и HTTP 404</small>
      </div>
      <button className="button button--secondary" onClick={download} disabled={state === 'working'}>
        {state === 'done' ? <Check size={16} /> : <Download size={16} />}
        {state === 'working' ? 'Подготовка Blob…' : state === 'done' ? 'Файл создан' : state === 'error' ? 'Повторить' : 'Скачать .exe'}
      </button>
    </div>
  );
}
