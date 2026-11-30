import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays,
  currentStageIndex,
  currentStageName,
  fieldKey,
  fillPlaceholders,
  nextWorkflowId,
  openTasks,
  parseTemplate,
  parseWorkflow,
  progress,
  startWorkflow,
  templateToMarkdown,
  updateTask,
  updateWorkflow,
  workflowToMarkdown,
} from '../src/index.js';

const TEMPLATE = `---
type: template
name: Procurement request
prefix: pr
owner: { group: finance }
fields:
  - { label: Vendor }
  - { key: amount, label: Amount, type: money, required: true }
stages:
  - name: Request
    tasks:
      - { title: Fill in the request form, document: Request form.md, person: jane, due_in: 2 }
  - name: Approval
    tasks:
      - { title: Manager approval, group: management, approval: true, due_in: 3 }
      - Check the budget
  - name: Order
    tasks: []
custom: kept
---

How we buy things.
`;

const NOW = new Date(2026, 10, 30, 9, 15);

test('parseTemplate reads stages, tasks, fields and keeps unknown keys', () => {
  const { template, body } = parseTemplate(TEMPLATE);
  assert.equal(template.name, 'Procurement request');
  assert.equal(template.prefix, 'PR');
  assert.deepEqual(template.owner, { group: 'finance' });
  assert.deepEqual(template.fields, [
    { key: 'vendor', label: 'Vendor', type: 'text' },
    { key: 'amount', label: 'Amount', type: 'money', required: true },
  ]);
  assert.equal(template.stages.length, 3);
  assert.deepEqual(template.stages[1]!.tasks[1], { title: 'Check the budget' });
  assert.equal(template.stages[1]!.tasks[0]!.approval, true);
  assert.equal(template.extra.custom, 'kept');
  assert.equal(body, 'How we buy things.\n');
});

test('templates survive a round trip through Markdown', () => {
  const { template, body } = parseTemplate(TEMPLATE);
  const again = parseTemplate(templateToMarkdown(template, body));
  assert.deepEqual(again.template, template);
  assert.equal(again.body, body);
});

test('startWorkflow copies the stages, starts the first one and dates its tasks', () => {
  const { template } = parseTemplate(TEMPLATE);
  const w = startWorkflow(template, { id: 'PR-0001', title: 'Laptops', fields: { amount: '4200' }, by: 'Seth', now: NOW });
  assert.equal(w.status, 'active');
  assert.equal(w.created, '2026-11-30');
  assert.deepEqual(w.owner, { group: 'finance' });
  assert.deepEqual(w.fields, { vendor: '', amount: '4200' });
  assert.equal(w.stages[0]!.started, '2026-11-30');
  assert.equal(w.stages[0]!.tasks[0]!.due, '2026-12-02');
  assert.equal(w.stages[1]!.started, undefined);
  assert.equal(w.stages[1]!.tasks[0]!.due, undefined);
  assert.equal(currentStageName(w), 'Request');
  assert.deepEqual(openTasks(w).map((t) => t.id), ['s1t1']);
  assert.equal(w.activity[0]!.by, 'Seth');
});

test('finishing a stage moves to the next, and finishing all completes the workflow', () => {
  const { template } = parseTemplate(TEMPLATE);
  let w = startWorkflow(template, { id: 'PR-0001', title: 'Laptops', now: NOW });
  w = updateTask(w, 's1t1', { status: 'done' }, { by: 'Jane', now: NOW });
  assert.equal(currentStageIndex(w), 1);
  assert.equal(w.stages[1]!.started, '2026-11-30');
  assert.equal(w.stages[1]!.tasks[0]!.due, '2026-12-03');
  assert.equal(w.stages[0]!.tasks[0]!.done_by, 'Jane');
  assert.ok(w.activity.some((a) => a.text === 'Moved to stage “Approval”'));

  w = updateTask(w, 's2t1', { status: 'done' }, { now: NOW });
  assert.ok(w.activity.some((a) => a.text === 'Approved “Manager approval”'));
  w = updateTask(w, 's2t2', { status: 'skipped', note: 'Under limit' }, { now: NOW });
  // The last stage has no tasks, so the workflow is complete.
  assert.equal(w.status, 'done');
  assert.equal(w.closed, '2026-11-30');
  assert.deepEqual(progress(w), { done: 3, total: 3 });

  // Reopening a task reopens the workflow.
  w = updateTask(w, 's2t2', { status: 'todo' }, { now: NOW });
  assert.equal(w.status, 'active');
  assert.equal(w.closed, undefined);
  assert.equal(currentStageName(w), 'Approval');
});

test('assigning a task records who it went to', () => {
  const { template } = parseTemplate(TEMPLATE);
  let w = startWorkflow(template, { id: 'PR-0001', title: 'Laptops', now: NOW });
  w = updateTask(w, 's1t1', { group: 'purchasing', person: 'bob' }, { now: NOW, label: (a) => (a.person === 'bob' ? 'Bob Smith' : (a.group ?? 'nobody')) });
  assert.equal(w.stages[0]!.tasks[0]!.person, 'bob');
  assert.equal(w.stages[0]!.tasks[0]!.group, 'purchasing');
  assert.equal(w.activity.at(-1)!.text, 'Assigned “Fill in the request form” to Bob Smith');
  w = updateTask(w, 's1t1', { person: '' }, { now: NOW });
  assert.equal(w.stages[0]!.tasks[0]!.person, undefined);
  assert.equal(w.activity.at(-1)!.text, 'Assigned “Fill in the request form” to purchasing');
});

test('workflows survive a round trip through Markdown', () => {
  const { template } = parseTemplate(TEMPLATE);
  let w = startWorkflow(template, { id: 'PR-0001', title: 'Laptops: 5 × ThinkPad', fields: { vendor: 'Dell "Direct"' }, now: NOW });
  w = updateTask(w, 's1t1', { status: 'done', note: 'Sent to Jane' }, { by: 'Seth', now: NOW });
  w = updateWorkflow(w, { status: 'on-hold', due: '2026-12-24' }, { now: NOW });
  const md = workflowToMarkdown(w, 'Notes.\n');
  const back = parseWorkflow(md);
  assert.deepEqual(back.workflow, w);
  assert.equal(back.body, 'Notes.\n');
  assert.match(md, /^---\ntype: workflow\nid: PR-0001\n/);
});

test('parseWorkflow makes task ids unique and tolerates junk', () => {
  const { workflow } = parseWorkflow('---\nstages:\n  - name: A\n    tasks: [{ id: x, title: One }, { id: x, title: Two }, 7, { status: bogus, title: Three }]\nstatus: weird\n---\n');
  assert.deepEqual(workflow.stages[0]!.tasks.map((t) => t.id), ['x', 'x-2', 's1t4']);
  assert.equal(workflow.stages[0]!.tasks[2]!.status, 'todo');
  assert.equal(workflow.status, 'active');
  assert.equal(parseWorkflow('not yaml at all').workflow.stages.length, 0);
});

test('ids, field keys, dates and placeholders', () => {
  assert.equal(nextWorkflowId('PR', ['PR-0001', 'PR-0009', 'HR-0100', 'PR-x']), 'PR-0010');
  assert.equal(nextWorkflowId('PR', []), 'PR-0001');
  assert.equal(fieldKey('Vendor name / ID'), 'vendor_name_id');
  assert.equal(addDays('2026-12-30', 3), '2027-01-02');
  assert.equal(fillPlaceholders('To {{ vendor }} for {{amount}} ({{nope}})', { vendor: 'Dell', amount: '$5' }), 'To Dell for $5 ({{nope}})');
});
