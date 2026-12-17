import { Box, Settings2 } from 'lucide-react';
import type { BlockProject } from '../types';

const TYPE_SHORT: Record<string, string> = {
  int: 'INT', 'unsigned int': 'UINT', long: 'LONG', 'unsigned long': 'ULONG',
  bool: 'BOOL', boolean: 'BOOL', float: 'FLOAT', double: 'FLOAT', byte: 'BYTE',
  char: 'CHAR', String: 'STRING', uint8_t: 'BYTE', int8_t: 'BYTE', int16_t: 'INT',
  uint16_t: 'UINT', int32_t: 'LONG', uint32_t: 'ULONG', size_t: 'SIZE',
};

function typeClass(type: string): string {
  if (type === 'bool' || type === 'boolean') return 'boolean';
  if (type === 'String') return 'string';
  if (type === 'float' || type === 'double') return 'float';
  return 'number';
}

export default function BlockPreview({ project, compact = false }: { project: BlockProject; compact?: boolean }) {
  const ports = project.ports.filter((port) => port.enabled).sort((a, b) => a.position - b.position);
  const inputs = ports.filter((port) => port.role === 'input');
  const outputs = ports.filter((port) => port.role === 'output');
  const parameters = ports.filter((port) => port.role === 'parameter');
  const rows = Math.max(inputs.length + (project.settings.enableInput ? 1 : 0), outputs.length, 1);

  return (
    <div className={`block-preview ${compact ? 'block-preview--compact' : ''}`}>
      <div className="block-preview__canvas">
        <div className="fl-block" style={{ minHeight: `${Math.max(148, rows * 38 + 86)}px` }}>
          <div className="fl-block__header">
            <Box size={15} />
            <span>{project.label || project.name || 'CustomBlock'}</span>
            <small>CODE</small>
          </div>
          <div className="fl-block__body">
            <div className="fl-block__side fl-block__side--inputs">
              {project.settings.enableInput && (
                <div className="fl-port" title="Разрешение выполнения">
                  <i className="fl-port__pin boolean" /><span>En</span><small>BOOL</small>
                </div>
              )}
              {inputs.map((port) => (
                <div className="fl-port" key={port.id} title={port.comment || port.label}>
                  <i className={`fl-port__pin ${typeClass(port.type)}`} /><span>{port.name}</span><small>{TYPE_SHORT[port.type] ?? port.type}</small>
                </div>
              ))}
            </div>
            <div className="fl-block__center"><span>{project.name}</span><small>v{project.version}</small></div>
            <div className="fl-block__side fl-block__side--outputs">
              {outputs.map((port) => (
                <div className="fl-port" key={port.id} title={port.comment || port.label}>
                  <small>{TYPE_SHORT[port.type] ?? port.type}</small><span>{port.name}</span><i className={`fl-port__pin ${typeClass(port.type)}`} />
                </div>
              ))}
            </div>
          </div>
          {parameters.length > 0 && (
            <div className="fl-block__params">
              <Settings2 size={12} />
              <span>{parameters.length} {parameters.length === 1 ? 'параметр' : parameters.length < 5 ? 'параметра' : 'параметров'}</span>
              <div>{parameters.slice(0, compact ? 2 : 4).map((port) => <code key={port.id}>{port.name}</code>)}{parameters.length > (compact ? 2 : 4) && <code>+{parameters.length - (compact ? 2 : 4)}</code>}</div>
            </div>
          )}
        </div>
      </div>
      <div className="block-preview__legend">
        <span><i className="boolean" /> Boolean</span><span><i className="number" /> Integer</span><span><i className="float" /> Float</span><span><i className="string" /> String</span>
      </div>
    </div>
  );
}
