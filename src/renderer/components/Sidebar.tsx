import React from 'react';
import { useAppStore, AccountSub, AdminSub, ModuleKey, PortfolioSub } from '../store/useAppStore';
import { NavIcon } from './UI';

const NAV: Array<[ModuleKey, string]> = [
  ['dash', 'Dashboard'],
  ['con', 'Contacts'],
  ['acc', 'Accounts'],
  ['tsk', 'Tasks'],
  ['job', 'Jobs'],
  ['rep', 'Reports'],
  ['adm', 'Admin'],
];

const ACC: Array<[AccountSub, string]> = [
  ['tr', 'Transactions'],
  ['inv', 'Invoices'],
  ['bl', 'Bills'],
  ['pay', 'Payroll'],
];

const ADM_GROUPS: Array<[string, Array<[AdminSub, string]>]> = [
  [
    'System',
    [
      ['bz', 'Businesses'],
      ['cs', 'Company settings'],
      ['bk', 'Banking details'],
    ],
  ],
  [
    'Rules',
    [
      ['tx', 'Tax (GST and PAYG)'],
      ['pl', 'Payroll and leave'],
      ['wa', 'Work and alerts'],
    ],
  ],
  ['Lists', [['ls', 'Lists']]],
  [
    'Security',
    [
      ['sc', 'Login & security'],
      ['ap', 'Appearance (night vision)'],
    ],
  ],
  [
    'Activity',
    [
      ['au', 'Audit log'],
      ['bu', 'Backup'],
    ],
  ],
];

const PORT_GROUPS: Array<[string, Array<[PortfolioSub, string]>]> = [
  [
    'Business',
    [
      ['fe', 'Rates & Fees'],
      ['ca', 'Chart of Accounts'],
    ],
  ],
  [
    'Templates',
    [
      ['ti', 'Invoice template'],
      ['tb', 'Bill template'],
      ['tp', 'Payslip templates'],
    ],
  ],
  ['Team', [['ur', 'User roles']]],
];

export function Sidebar() {
  const module = useAppStore((s) => s.module);
  const accSub = useAppStore((s) => s.accSub);
  const admSub = useAppStore((s) => s.admSub);
  const portSub = useAppStore((s) => s.portSub);
  const businesses = useAppStore((s) => s.businesses);
  const activeBusinessId = useAppStore((s) => s.activeBusinessId);
  const navigate = useAppStore((s) => s.navigate);
  const setAccSub = useAppStore((s) => s.setAccSub);
  const setAdmSub = useAppStore((s) => s.setAdmSub);
  const setPortSub = useAppStore((s) => s.setPortSub);

  const biz = businesses.find((b) => b.id === activeBusinessId);

  if (module === 'adm') {
    return (
      <nav className="sd">
        <button type="button" onClick={() => navigate('dash')}>
          ← Dashboard
        </button>
        <h4>ADMIN – WHOLE SYSTEM</h4>
        {ADM_GROUPS.map(([group, items]) => (
          <React.Fragment key={group}>
            <h4>{group}</h4>
            {items.map(([k, label]) => (
              <button
                key={k}
                type="button"
                className={admSub === k ? 'on' : ''}
                onClick={() => setAdmSub(k)}
              >
                {label}
              </button>
            ))}
          </React.Fragment>
        ))}
        <hr style={{ border: 0, borderTop: '1px solid var(--ln)', margin: '12px 0' }} />
        <button type="button" onClick={() => navigate('port')}>
          Portfolio Settings →
        </button>
      </nav>
    );
  }

  if (module === 'port') {
    return (
      <nav className="sd">
        <button type="button" onClick={() => navigate('dash')}>
          ← Dashboard
        </button>
        <h4>PORTFOLIO SETTINGS</h4>
        <div style={{ margin: '0 12px 6px', fontWeight: 700, color: 'var(--ti)' }}>
          {biz?.name}
        </div>
        {PORT_GROUPS.map(([group, items]) => (
          <React.Fragment key={group}>
            <h4>{group}</h4>
            {items.map(([k, label]) => (
              <button
                key={k}
                type="button"
                className={portSub === k ? 'on' : ''}
                onClick={() => setPortSub(k)}
              >
                {label}
              </button>
            ))}
          </React.Fragment>
        ))}
        <hr style={{ border: 0, borderTop: '1px solid var(--ln)', margin: '12px 0' }} />
        <button type="button" onClick={() => navigate('adm')}>
          Admin (whole system) →
        </button>
      </nav>
    );
  }

  return (
    <nav className="sd">
      {NAV.map(([k, label]) => (
        <React.Fragment key={k}>
          <button
            type="button"
            className={module === k ? 'on' : ''}
            onClick={() => navigate(k)}
          >
            <NavIcon name={k} />
            {label}
          </button>
          {k === 'acc' && module === 'acc'
            ? ACC.map(([a, bl]) => (
                <button
                  key={a}
                  type="button"
                  className={`s2 ${accSub === a ? 'on' : ''}`}
                  onClick={() => setAccSub(a)}
                >
                  {bl}
                </button>
              ))
            : null}
        </React.Fragment>
      ))}
    </nav>
  );
}
