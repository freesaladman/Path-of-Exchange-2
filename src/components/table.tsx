// Shared table helpers: sortable headers and type-anywhere search.
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";

export interface SortState<K extends string> {
  key: K;
  desc: boolean;
}

/** Sorts rows by the active column; clicking a header toggles direction. Null (unknown) is always last. */
export function useSorted<T, K extends string>(rows: T[], get: (row: T, key: K) => string | number | null, initial: SortState<K>) {
  const [sort, setSort] = useState(initial);
  const sorted = useMemo(
    () =>
      [...rows].sort((a, b) => {
        const [x, y] = [get(a, sort.key), get(b, sort.key)];
        if (x === null || y === null) return Number(x === null) - Number(y === null);
        const c = x < y ? -1 : x > y ? 1 : 0;
        return sort.desc ? -c : c;
      }),
    // get is a stable-enough accessor defined inline by callers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, sort],
  );
  const Th = ({ k, label, right, title }: { k: K; label: string; right?: boolean; title?: string }) => (
    <th
      className={`sortable ${right ? "r" : ""}`}
      title={title}
      onClick={() => setSort((s) => (s.key === k ? { key: k, desc: !s.desc } : { key: k, desc: true }))}
    >
      {label}
      {sort.key === k ? (sort.desc ? " ▾" : " ▴") : ""}
    </th>
  );
  return { sorted, Th };
}

/**
 * Typing anywhere (outside another field) goes into the search box; Esc clears it.
 * Returns the query, its setter and a ref to attach to the search input.
 */
export function useTypeToSearch(): [string, (q: string) => void, RefObject<HTMLInputElement | null>] {
  const [query, setQuery] = useState("");
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if ((e.target as HTMLElement).closest("input, select, textarea")) return;
      if (e.key === "Escape") return setQuery("");
      if (e.key === "Backspace") return setQuery((q) => q.slice(0, -1));
      if (e.key.length !== 1) return;
      e.preventDefault();
      setQuery((q) => q + e.key);
      ref.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return [query, setQuery, ref];
}

export function SearchBox({ query, setQuery, inputRef, placeholder, count, total }: {
  query: string;
  setQuery: (q: string) => void;
  inputRef: RefObject<HTMLInputElement | null>;
  placeholder: string;
  count: number;
  total: number;
}) {
  return (
    <>
      <input
        ref={inputRef}
        className="search"
        placeholder={`${placeholder} (type anywhere, Esc clears)`}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            setQuery("");
            e.currentTarget.blur();
          }
        }}
      />
      <span className="muted small">
        {count} of {total}
      </span>
    </>
  );
}

export const PAGE_SIZE = 50;

/** Pages a (already sorted) list. Sorting happens before this, so it always covers every row. */
export function usePager(total: number, size = PAGE_SIZE) {
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(total / size));
  const at = Math.min(page, pages - 1);
  const Pager = () =>
    pages > 1 ? (
      <div className="pager">
        <button disabled={at === 0} onClick={() => setPage(0)}>«</button>
        <button disabled={at === 0} onClick={() => setPage(at - 1)}>‹</button>
        <span className="muted small">
          Page {at + 1} of {pages} · {at * size + 1}-{Math.min(total, (at + 1) * size)} of {total}
        </span>
        <button disabled={at >= pages - 1} onClick={() => setPage(at + 1)}>›</button>
        <button disabled={at >= pages - 1} onClick={() => setPage(pages - 1)}>»</button>
      </div>
    ) : null;
  return { start: at * size, end: (at + 1) * size, Pager };
}
