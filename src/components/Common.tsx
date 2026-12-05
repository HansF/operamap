import { Search } from "lucide-react";

export function Status({ error, what }: { error: string | null; what: string }) {
  return error ? (
    <div className="status error" role="alert">
      <p>The {what} could not be read.</p>
      <p className="mono">{error}</p>
      <button type="button" className="text-btn" onClick={() => location.reload()}>Reload</button>
    </div>
  ) : (
    <div className="status" role="status">
      <span className="spinner" aria-hidden="true" />
      <p>Opening the {what}…</p>
    </div>
  );
}

export function SearchBox({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  return (
    <search className="search">
      <Search size={14} aria-hidden="true" />
      <input type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={label} aria-label={label} />
    </search>
  );
}

interface PickerItem {
  id: string;
  title: string;
  sub: string;
  meta: string;
}

const LIMIT = 80;

export function Picker({ items, total, selected, onSelect }: { items: PickerItem[]; total: number; selected: string; onSelect: (id: string) => void }) {
  return (
    <>
      <ul className="picker scroll">
        {items.slice(0, LIMIT).map((i) => (
          <li key={i.id}>
            <button type="button" aria-current={i.id === selected} onClick={() => onSelect(i.id)}>
              <span className="p-title">{i.title}</span>
              <span className="p-sub">{i.sub}</span>
              <span className="p-meta mono">{i.meta}</span>
            </button>
          </li>
        ))}
        {!items.length && <li className="empty">Nothing matches that search.</li>}
      </ul>
      <p className="count-note mono">
        {Math.min(items.length, LIMIT)} shown · {items.length} match · {total} total
      </p>
    </>
  );
}
