/* Phase 0 内部 UI 原语：不引第三方组件库，先把层级/状态/尺寸固定下来。 */
import type { ButtonHTMLAttributes, ReactNode } from 'react';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'soft';
type Size = 'sm' | 'md' | 'lg';

export function Button({
  variant = 'secondary',
  size = 'md',
  className = '',
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size }) {
  return (
    <button className={`v1-btn v1-btn-${variant} v1-btn-${size} ${className}`} {...rest}>
      {children}
    </button>
  );
}

export function Panel({
  title,
  extra,
  children,
  className = '',
}: {
  title?: ReactNode;
  extra?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`v1-panel ${className}`}>
      {(title || extra) && (
        <header className="v1-panel-hd">
          <span>{title}</span>
          {extra && <span className="v1-panel-extra">{extra}</span>}
        </header>
      )}
      <div className="v1-panel-bd">{children}</div>
    </section>
  );
}

export function Badge({ tone = 'neutral', children }: { tone?: 'neutral' | 'ok' | 'warn' | 'bad' | 'brand'; children: ReactNode }) {
  return <span className={`v1-badge v1-badge-${tone}`}>{children}</span>;
}

export function Stat({ label, value, unit }: { label: string; value: ReactNode; unit?: string }) {
  return (
    <div className="v1-stat">
      <div className="v1-stat-k">{label}</div>
      <div className="v1-stat-v">
        {value}
        {unit && <span className="v1-stat-u">{unit}</span>}
      </div>
    </div>
  );
}

export function DataTable({ head, rows }: { head: string[]; rows: Array<Array<ReactNode>> }) {
  return (
    <div className="v1-table-wrap">
      <table className="v1-table">
        <thead>
          <tr>{head.map((h) => <th key={h}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
