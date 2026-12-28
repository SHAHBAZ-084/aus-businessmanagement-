import React, { useCallback, useEffect, useState } from 'react';
import { PATTERN_WEEKDAYS, WorkPatternJson, emptyWorkPatternJson } from '../../shared/workPattern';
import { DateField } from './DateField';
import { FieldRow } from './UI';

type PatternRow = {
  id: number;
  effective_from: string;
  cycle_weeks: 1 | 2;
  is_casual: boolean;
  pattern: WorkPatternJson;
};

export function EmployeeWorkPatternPanel({ contactId }: { contactId: number }) {
  const [rows, setRows] = useState<PatternRow[]>([]);
  const [rateRows, setRateRows] = useState<
    Array<{ id: number; effective_from: string; rate_cents: number }>
  >([]);
  const [effectiveFrom, setEffectiveFrom] = useState('');
  const [cycleWeeks, setCycleWeeks] = useState<1 | 2>(1);
  const [isCasual, setIsCasual] = useState(false);
  const [pattern, setPattern] = useState<WorkPatternJson>(emptyWorkPatternJson());
  const [rateDate, setRateDate] = useState('');
  const [rateDollars, setRateDollars] = useState('');
  const [msg, setMsg] = useState('');

  const reload = useCallback(async () => {
    const [patterns, rates] = await Promise.all([
      window.api.workPattern.list(contactId),
      window.api.workPattern.listRates(contactId),
    ]);
    setRows(patterns as PatternRow[]);
    setRateRows(rates);
  }, [contactId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const setDayHours = (week: 'week1' | 'week2', day: string, v: string) => {
    setPattern((p) => ({
      ...p,
      [week]: { ...p[week], [day]: v === '' ? null : Number(v) },
    }));
  };

  const savePattern = async () => {
    setMsg('');
    const res = await window.api.workPattern.save(contactId, {
      effective_from: effectiveFrom,
      cycle_weeks: cycleWeeks,
      is_casual: isCasual,
      pattern,
    });
    if (!res.ok) {
      setMsg(res.error || 'Could not save pattern');
      return;
    }
    setMsg('Work pattern saved');
    void reload();
  };

  const saveRate = async () => {
    setMsg('');
    const res = await window.api.workPattern.saveRate(contactId, {
      effective_from: rateDate,
      rate_cents: Math.round(Number(rateDollars || 0) * 100),
    });
    if (!res.ok) {
      setMsg(res.error || 'Could not save rate');
      return;
    }
    setMsg('Rate row saved');
    setRateDollars('');
    void reload();
  };

  return (
    <div style={{ marginTop: 16 }}>
      <h3 className="st">Work pattern (optional)</h3>
      <p className="mu">
        Blank day = 0 h when a pattern exists. No pattern uses default hours scaled to working days
        in the period. Casual = no prefill on payslips.
      </p>
      <FieldRow label="Pattern start (week 1 begins)">
        <DateField value={effectiveFrom} onChange={setEffectiveFrom} />
      </FieldRow>
      <FieldRow label="Cycle">
        <select
          className="in"
          value={cycleWeeks}
          onChange={(e) => setCycleWeeks(Number(e.target.value) === 2 ? 2 : 1)}
        >
          <option value={1}>1 week</option>
          <option value={2}>2 weeks</option>
        </select>
      </FieldRow>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
        <input type="checkbox" checked={isCasual} onChange={(e) => setIsCasual(e.target.checked)} />
        Casual / irregular (no payslip prefill)
      </label>
      {!isCasual ? (
        <>
          {(['week1', 'week2'] as const)
            .filter((w) => w === 'week1' || cycleWeeks === 2)
            .map((week) => (
              <div key={week} style={{ marginBottom: 12 }}>
                <b>{week === 'week1' ? 'Week 1 hours' : 'Week 2 hours'}</b>
                <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
                  {PATTERN_WEEKDAYS.map((d) => (
                    <label key={`${week}-${d}`} style={{ width: 72 }}>
                      {d}
                      <input
                        className="in"
                        style={{ width: '100%' }}
                        inputMode="decimal"
                        value={
                          pattern[week]?.[d] === null || pattern[week]?.[d] === undefined
                            ? ''
                            : String(pattern[week]?.[d])
                        }
                        onChange={(e) => setDayHours(week, d, e.target.value)}
                      />
                    </label>
                  ))}
                </div>
              </div>
            ))}
        </>
      ) : null}
      <button type="button" className="b bl" onClick={() => void savePattern()}>
        Save work pattern
      </button>
      {rows.length ? (
        <ul className="mu" style={{ marginTop: 12 }}>
          {rows.map((r) => (
            <li key={r.id}>
              From {r.effective_from}: {r.is_casual ? 'Casual' : `${r.cycle_weeks}-week roster`}
            </li>
          ))}
        </ul>
      ) : null}

      <h3 className="st" style={{ marginTop: 20 }}>
        Pay rate history (optional)
      </h3>
      <p className="mu">Dates before the first row use the current rate on the employee card.</p>
      <FieldRow label="Effective from">
        <DateField value={rateDate} onChange={setRateDate} />
      </FieldRow>
      <FieldRow label="Rate ($)">
        <input
          className="in"
          value={rateDollars}
          onChange={(e) => setRateDollars(e.target.value)}
        />
      </FieldRow>
      <button type="button" className="b bl" onClick={() => void saveRate()}>
        Add / update rate row
      </button>
      {rateRows.length ? (
        <ul className="mu">
          {rateRows.map((r) => (
            <li key={r.id}>
              From {r.effective_from}: ${(r.rate_cents / 100).toFixed(2)}
            </li>
          ))}
        </ul>
      ) : null}
      {msg ? <p className="mu">{msg}</p> : null}
    </div>
  );
}