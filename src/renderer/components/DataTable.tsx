import React from 'react';

export interface DataTableRow {
  key?: string | number;
  onClick?: () => void;
  cells: React.ReactNode[];
}

export function DataTable({
  headers,
  rows,
  fit,
}: {
  headers: string[];
  rows: DataTableRow[];
  /** Drop the forced min-width so form line tables don't need a horizontal scrollbar. */
  fit?: boolean;
}) {
  const isRight = (h: string) => h.startsWith('>');
  const label = (h: string) => (isRight(h) ? h.slice(1) : h);

  return (
    <div className={fit ? 'tw tw-fit' : 'tw'}>
      <table className={fit ? 'tb tb-fit' : 'tb'}>
        <thead>
          <tr>
            {headers.map((h, i) => (
              <th key={i} className={isRight(h) ? 'r' : undefined}>
                {label(h)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={headers.length} className="em">
                Nothing to show here yet.
              </td>
            </tr>
          ) : (
            rows.map((row, ri) => (
              <tr
                key={row.key ?? ri}
                className={row.onClick ? 'rw' : undefined}
                onClick={row.onClick}
              >
                {row.cells.map((cell, ci) => (
                  <td key={ci} className={isRight(headers[ci] || '') ? 'r' : undefined}>
                    {cell}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
