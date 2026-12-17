import { useMemo } from 'react';
import { diffLines } from './CodeMap';

export default function FixDiff({ before, after }: { before: string; after: string }) {
  const rows = useMemo(() => diffLines(before, after), [before, after]);
  return (
    <div className="fix-diff">
      <div className="fix-diff__headers"><span>До исправления</span><span>После исправления</span></div>
      <div className="fix-diff__rows">{rows.map((row) => <div className="fix-diff__row" key={row.key}>
        <div className={`diff-line ${row.left ? `diff-line--${row.left.kind}` : 'diff-line--empty'}`}><span>{row.left?.number ?? ''}</span><code>{row.left?.text || ' '}</code></div>
        <div className={`diff-line ${row.right ? `diff-line--${row.right.kind}` : 'diff-line--empty'}`}><span>{row.right?.number ?? ''}</span><code>{row.right?.text || ' '}</code></div>
      </div>)}</div>
    </div>
  );
}
