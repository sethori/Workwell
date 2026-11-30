import { AGENTS_FILE, DIRS, ORG_FILE, TEMPLATE_FILE, WORKFLOW_FILE } from '@notes/shared';

/**
 * Files a new workspace starts with: agent instructions, a small org chart and
 * an example procurement workflow with its SOP. Each is written only if it
 * doesn't exist, so your edits (including to AGENTS.md) are never overwritten.
 */
export function starterFiles(): Record<string, string> {
  const t = `${DIRS.templates}/Procurement request`;
  return {
    [AGENTS_FILE]: AGENTS_MD,
    [ORG_FILE]: ORG_MD,
    [`${t}/${TEMPLATE_FILE}`]: PROCUREMENT_TEMPLATE,
    [`${t}/Request form.md`]: REQUEST_FORM,
    [`${t}/Quote comparison.md`]: QUOTE_COMPARISON,
    [`${DIRS.sops}/Procurement.md`]: PROCUREMENT_SOP,
  };
}

export const AGENTS_MD = `<!-- Thoughtwell workspace instructions for AI agents, format v2. Edit freely: Thoughtwell never overwrites this file. -->
# Instructions for AI agents

This folder is a Thoughtwell workspace: the owner's workflows (procurement
requests and other processes), the documents each one produces, the templates
they start from, standard operating procedures and an org chart. Everything is
plain Markdown with YAML frontmatter.

| Folder | What it is |
| --- | --- |
| \`${DIRS.workflows}/<ID Title>/\` | One folder per workflow. \`${WORKFLOW_FILE}\` holds its stages, tasks, assignees, fields and activity; the other files are its documents and attachments. |
| \`${DIRS.templates}/<Name>/\` | How a kind of workflow goes. \`${TEMPLATE_FILE}\` lists stages, tasks and fields; the other \`.md\` files are document templates with \`{{field}}\` placeholders. |
| \`${DIRS.sops}/\` | Standard operating procedures. |
| \`${ORG_FILE}\` | Groups and people. Tasks are assigned by their ids. |

## The rules

1. **Prefer the Thoughtwell MCP server** (\`thoughtwell\`) when you have it: its
   tools start workflows, update tasks and write documents safely. It can write
   only inside \`${DIRS.workflows}/\` and never deletes anything.
2. **Don't change templates, SOPs or the org chart** unless the owner asks you to.
3. **Never delete files.** Move them only if asked.
4. If you edit \`${WORKFLOW_FILE}\` by hand, keep its YAML valid and keep keys you
   don't recognize. Task \`status\` is one of \`todo\`, \`doing\`, \`done\`, \`skipped\`;
   workflow \`status\` is one of \`active\`, \`on-hold\`, \`done\`, \`cancelled\`.
   Add a line to \`activity\` for what you did, with \`by:\` set to your name.
5. Documents are GitHub-flavored Markdown. Link to other documents with
   \`[[Document name]]\` or relative links, and to attachments in \`attachments/\`.
`;

const ORG_MD = `---
type: org
groups:
  - { id: organization, name: My organization, kind: Organization }
  - { id: finance, name: Finance, parent: organization, kind: Department }
  - { id: purchasing, name: Purchasing, parent: finance, kind: Team }
  - { id: management, name: Management, parent: organization, kind: Department }
people: []
---

# Org chart

Groups and people for assigning workflow tasks. Edit it on the Org chart page.
`;

const PROCUREMENT_TEMPLATE = `---
type: template
name: Procurement request
description: Buying goods or services, from request to payment.
prefix: PR
owner: { group: purchasing }
fields:
  - { key: requester, label: Requester, required: true }
  - { key: item, label: What is needed, type: longtext, required: true }
  - { key: vendor, label: Preferred vendor }
  - { key: amount, label: Estimated cost, type: money }
  - { key: needed_by, label: Needed by, type: date }
stages:
  - name: Request
    tasks:
      - { title: Complete the request form, document: Request form.md, sop: SOPs/Procurement.md, due_in: 2 }
      - { title: Confirm budget is available, group: finance, due_in: 3 }
  - name: Quotes
    tasks:
      - { title: Get at least three quotes, document: Quote comparison.md, group: purchasing, due_in: 7 }
      - { title: Choose a vendor, group: purchasing, due_in: 9 }
  - name: Approval
    tasks:
      - { title: Manager approval, group: management, approval: true, due_in: 3 }
  - name: Order
    tasks:
      - { title: Issue the purchase order, group: purchasing, due_in: 2 }
      - { title: Receive and inspect the goods, due_in: 14 }
  - name: Close out
    tasks:
      - { title: Match invoice to PO and receipt, group: finance, due_in: 5 }
      - { title: Pay the invoice, group: finance, due_in: 10 }
---

An example template. Change its stages, tasks and fields on the Templates page,
or make your own.
`;

const REQUEST_FORM = `# Purchase request {{id}}

| | |
| --- | --- |
| **Requester** | {{requester}} |
| **Date** | {{created}} |
| **Needed by** | {{needed_by}} |
| **Preferred vendor** | {{vendor}} |
| **Estimated cost** | {{amount}} |

## What is needed

{{item}}

## Why it is needed



## Budget line



## Sign-off

- [ ] Requester
- [ ] Budget holder
`;

const QUOTE_COMPARISON = `# Quote comparison for {{id}}: {{title}}

| Vendor | Quote | Delivery | Notes |
| --- | --- | --- | --- |
| | | | |
| | | | |
| | | | |

## Recommendation



Attach each quote below (drag the files onto this page).
`;

const PROCUREMENT_SOP = `# Procurement

How we buy goods and services.

## When to use this

Use a **Procurement request** workflow for any purchase that isn't paid with a
company card.

## Steps

1. **Request.** The requester completes the request form. Finance confirms the
   budget is available.
2. **Quotes.** Purchasing gets at least three quotes for anything over the
   single-quote limit and records them in the quote comparison.
3. **Approval.** The requester's manager approves the chosen quote.
4. **Order.** Purchasing issues the purchase order. The requester receives and
   inspects the goods.
5. **Close out.** Finance matches the invoice to the order and the receipt, then
   pays it.

## Records

Keep the request form, the quotes and the purchase order in the workflow's
folder.
`;
