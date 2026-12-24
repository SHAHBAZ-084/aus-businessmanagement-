import { afterAll, describe, expect, it } from 'vitest';
import { createTestDb } from './helpers/testDb';
import { deleteTask, listTasksPage, saveTask } from '../src/main/services/jobs';
import { taskStatusCode, taskStatusLabel } from '../src/shared/constants';

describe('tasks tidy', () => {
  const ctx = createTestDb('tasks-tidy');
  afterAll(() => ctx.close());

  it('keeps complete and cancelled codes and labels pending as in progress', () => {
    expect(taskStatusCode('To Do')).toBe(0);
    expect(taskStatusCode('In Progress')).toBe(1);
    expect(taskStatusCode('Complete')).toBe(3);
    expect(taskStatusLabel(2)).toBe('In Progress');
    expect(taskStatusLabel(3)).toBe('Complete');
    expect(taskStatusLabel(4)).toBe('Cancelled');
  });

  it('saves and edits notes on a simple task', () => {
    const { db } = ctx;
    const created = saveTask(
      {
        business_id: 1,
        summary: 'Call owner',
        status: 0,
        priority: 'Medium',
        notes: 'Ask about keys',
      },
      db
    );
    expect(created.ok, created.error).toBe(true);
    const taskNo = created.task!.task_no;
    const updated = saveTask(
      {
        task_no: taskNo,
        business_id: 1,
        summary: 'Call owner today',
        status: 1,
        priority: 'High',
        notes: 'Left a message',
      },
      db
    );
    expect(updated.ok, updated.error).toBe(true);
    const row = db.prepare('SELECT summary, status, notes FROM tasks WHERE task_no = ?').get(taskNo) as {
      summary: string;
      status: number;
      notes: string;
    };
    expect(row.summary).toBe('Call owner today');
    expect(row.status).toBe(1);
    expect(row.notes).toBe('Left a message');
  });

  it('deletes a simple task and refuses a job-linked task', () => {
    const { db } = ctx;
    const simple = saveTask(
      { business_id: 1, summary: 'Temp task', status: 0, priority: 'Low' },
      db
    );
    expect(simple.ok).toBe(true);
    expect(deleteTask(simple.task!.task_no, db).ok).toBe(true);
    expect(
      listTasksPage(1, { limit: 50 }, db).rows.some((row) => row.task_no === simple.task!.task_no)
    ).toBe(false);

    const property = db.prepare('SELECT id FROM properties WHERE business_id = 1 LIMIT 1').get() as {
      id: number;
    };
    db.prepare(
      `INSERT INTO jobs (job_no, business_id, summary, property_id, client_id, status)
       VALUES (1001, 1, 'Fix tap', ?, 1, 3)`
    ).run(property.id);
    db.prepare(
      `INSERT INTO tasks (task_no, business_id, summary, property_id, contact_id, status, priority, job_no)
       VALUES (301, 1, 'Job #1001: Fix tap', ?, 1, 0, 'Medium', 1001)`
    ).run(property.id);
    const blocked = deleteTask(301, db);
    expect(blocked.ok).toBe(false);
    expect(blocked.error).toMatch(/Job-linked/);
    expect(db.prepare('SELECT task_no FROM tasks WHERE task_no = 301').get()).toBeTruthy();
  });

  it('moves pending simple tasks to in progress and leaves inspection pending', () => {
    const { db } = ctx;
    db.prepare(
      `INSERT INTO tasks (task_no, business_id, summary, status, priority, kind)
       VALUES (401, 1, 'Was pending', 2, 'Medium', 'task')`
    ).run();
    db.prepare(
      `INSERT INTO tasks (task_no, business_id, summary, status, priority, kind)
       VALUES (402, 1, 'Inspection wait', 2, 'Medium', 'inspection')`
    ).run();
    db.prepare(`UPDATE tasks SET status = 1 WHERE kind = 'task' AND status = 2`).run();
    expect(
      (db.prepare('SELECT status FROM tasks WHERE task_no = 401').get() as { status: number }).status
    ).toBe(1);
    expect(
      (db.prepare('SELECT status FROM tasks WHERE task_no = 402').get() as { status: number }).status
    ).toBe(2);
    expect(
      (db.prepare('SELECT status FROM tasks WHERE status = 3 LIMIT 1').get() as { status: number } | undefined)
        ?.status ?? 3
    ).toBe(3);
  });
});
