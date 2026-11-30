import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assigneeLabel, groupTree, orgToMarkdown, parseOrg, peopleIn, removeGroup, slugId, wouldLoop } from '../src/index.js';

const ORG = `---
type: org
groups:
  - { id: company, name: Acme }
  - { id: finance, name: Finance, parent: company, kind: Department }
  - { id: purchasing, name: Purchasing, parent: finance, kind: Team }
  - { id: loop-a, name: Loop A, parent: loop-b }
  - { id: loop-b, name: Loop B, parent: loop-a }
  - { id: orphan, name: Orphan, parent: nowhere }
people:
  - { id: jane, name: Jane Doe, title: Controller, groups: [finance] }
  - { name: Bob Smith, groups: [purchasing, ghost] }
  - { name: Bob Smith }
---

Who does what.
`;

test('parseOrg reads groups and people, fixing bad parents, loops and ids', () => {
  const { org, body } = parseOrg(ORG);
  assert.equal(body, 'Who does what.\n');
  assert.equal(org.groups.find((g) => g.id === 'orphan')!.parent, undefined);
  // One of the two looping groups is moved to the top.
  assert.ok(org.groups.filter((g) => g.id.startsWith('loop')).some((g) => !g.parent));
  assert.deepEqual(org.people.map((p) => p.id), ['jane', 'bob-smith', 'bob-smith-2']);
  assert.deepEqual(org.people[1]!.groups, ['purchasing']);
});

test('org charts survive a round trip', () => {
  const { org, body } = parseOrg(ORG);
  assert.deepEqual(parseOrg(orgToMarkdown(org, body)).org, org);
});

test('people in a group include the groups below it', () => {
  const { org } = parseOrg(ORG);
  assert.deepEqual(peopleIn(org, 'finance').map((p) => p.id), ['bob-smith', 'jane']);
  assert.deepEqual(peopleIn(org, 'purchasing').map((p) => p.id), ['bob-smith']);
  assert.equal(peopleIn(org).length, 3);
  assert.equal(assigneeLabel(org, { group: 'finance', person: 'jane' }), 'Jane Doe · Finance');
  assert.equal(assigneeLabel(org, { group: 'gone' }), 'gone');
  assert.equal(assigneeLabel(org, {}), 'Unassigned');
});

test('tree, removing groups and loop checks', () => {
  const { org } = parseOrg(ORG);
  const tree = groupTree(org.groups);
  const acme = tree.find((n) => n.item.id === 'company')!;
  assert.equal(acme.children[0]!.item.id, 'finance');
  assert.ok(wouldLoop(org, 'company', 'purchasing'));
  assert.ok(!wouldLoop(org, 'purchasing', 'company'));
  const after = removeGroup(org, 'finance');
  assert.equal(after.groups.find((g) => g.id === 'purchasing')!.parent, 'company');
  assert.deepEqual(after.people.find((p) => p.id === 'jane')!.groups, []);
  assert.equal(slugId('Jürgen Müller', ['jurgen-muller']), 'jurgen-muller-2');
});
