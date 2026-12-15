import React from 'react';

export interface DataTableRow {
  key?: string | number;
  onClick?: () => void;
  cells: React.ReactNode[];
}

export function DataTable({
  headers,
  rows,
}: {
  headers: string[];
  rows: DataTableRow[];
}) {
  const isRight = (h: string) => h.startsWith('>');
  const label = (h: string) => (isRight(h) ? h.slice(1) : h);

  return (
    <div className="tw">
      <table className="tb">
        <thead>
          <tr>
            {headers.map((h) => (
              <th key={h} className={isRight(h) ? 'r' : undefined}>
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
