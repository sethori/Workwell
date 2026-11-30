// --smoke: checks the packaged app end to end on a throwaway workspace. Run by CI on the AppImage and
// the Windows build; prints SMOKE OK (from main.ts) or throws with what broke.
import { existsSync, statSync } from 'node:fs';
import type { BrowserWindow } from 'electron';
import type { VaultService } from '@workwell/vault';

export async function smokeTest(w: BrowserWindow, service: VaultService, deps: { exportPdf: (path: string) => Promise<string | null> }): Promise<void> {
  const run = <T>(js: string) => w.webContents.executeJavaScript(js, true) as Promise<T>;
  for (let i = 0; i < 100; i++) {
    if (await run<boolean>(`Boolean(document.querySelector('[data-app-ready]'))`)) break;
    await new Promise((r) => setTimeout(r, 100));
  }

  // The bridge, files, safety checks and workflow logic.
  const result = await run<string>(`(async () => {
    const tw = window.workwell;
    if (!tw) return 'no bridge in the window';
    if (!document.querySelector('[data-app-ready]')) return 'the app did not render';
    const paths = (await tw.list()).map((e) => e.path);
    for (const p of ['AGENTS.md', 'Org/Org chart.md', 'Templates/Procurement request/template.md', 'SOPs/Procurement.md', 'Workflows']) if (!paths.includes(p)) return 'missing ' + p;
    const [t] = await tw.templates();
    if (t?.template.name !== 'Procurement request') return 'starter template not found';
    const org = await tw.org();
    org.people.push({ id: 'jane', name: 'Jane Doe', title: 'Buyer', groups: ['purchasing'] });
    await tw.saveOrg(org);
    const dir = await tw.startWorkflow(t.dir, { title: 'Smoke laptops', fields: { requester: 'Smoke', item: 'zebra laptops' } });
    if (dir !== 'Workflows/PR-0001 Smoke laptops') return 'unexpected folder ' + dir;
    let wf = await tw.updateTask(dir, 's1t1', { status: 'done' });
    wf = await tw.updateTask(dir, 's1t2', { status: 'done', person: 'jane' });
    if (wf.stages[1].started === undefined) return 'the next stage did not start';
    const form = await tw.read(dir + '/Request form.md');
    if (!form.content.includes('zebra laptops')) return 'the request form was not filled in';
    await tw.write(dir + '/Request form.md', form.content + 'more\\n', form.version);
    try { await tw.write(dir + '/Request form.md', 'stale', form.version); return 'a stale write was not refused'; } catch (e) { if (!e.message.startsWith('[conflict]')) return 'wrong error: ' + e.message; }
    try { await tw.read('../outside.md'); return 'read outside the workspace'; } catch (e) { if (!e.message.startsWith('[outside]')) return 'wrong error: ' + e.message; }
    const hits = await tw.search('zebra');
    if (!hits.some((h) => h.path === dir + '/Request form.md')) return 'search did not find the form';
    const res = await fetch('vault://f/AGENTS.md');
    if (!res.ok) return 'vault:// returned ' + res.status;
    const part = await fetch('vault://f/AGENTS.md', { headers: { Range: 'bytes=0-9' } });
    if (part.status !== 206 || (await part.text()).length !== 10) return 'range requests do not work';
    return 'ok';
  })()`);
  if (result !== 'ok') throw new Error(result);

  const pdf = await deps.exportPdf('SOPs/Procurement.md');
  if (!pdf || !existsSync(pdf) || statSync(pdf).size < 1000) throw new Error('PDF export did not produce a file');

  await uiChecks(w, service);
}

/** Drives the real UI: home, the workflow list and page, ticking a task, editing a document, templates, org chart, search. */
export async function uiChecks(w: BrowserWindow, service: VaultService): Promise<void> {
  const dir = 'Workflows/PR-0001 Smoke laptops';
  const result = (await w.webContents.executeJavaScript(
    `(async () => {
      const $ = (s) => document.querySelector(s);
      const wait = async (what, fn, ms = 5000) => {
        for (let t = 0; t < ms; t += 50) { const v = fn(); if (v) return v; await new Promise((r) => setTimeout(r, 50)); }
        throw new Error('timed out waiting for ' + what);
      };
      const text = () => document.body.innerText;
      const click = (el) => el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      const rail = (label) => $('.rail [aria-label^="' + label + '"]');
      try {
        click(rail('Home'));
        await wait('home', () => text().includes('Open tasks') && text().includes('Get at least three quotes'));

        click(rail('Workflows'));
        click(await wait('workflow row', () => $('[data-wf="${dir}"]')));
        // The title is an editable field, so it isn't in the page's text.
        await wait('workflow page', () => $('.stepper') && $('.title-input') && $('.title-input').value === 'Smoke laptops');
        if (!$('[data-task="s1t1"] .task-check.on')) return 'finished task not shown as done';
        click(await wait('task check', () => $('[data-task="s2t1"] .task-check')));
        let disk = '';
        for (let t = 0; t < 4000 && !/status: done[\\s\\S]*Get at least three quotes|Get at least three quotes\\n\\s+status: done/.test(disk); t += 100) {
          await new Promise((r) => setTimeout(r, 100));
          disk = (await window.workwell.read('${dir}/workflow.md')).content;
        }
        if (!/title: Get at least three quotes\\n\\s+status: done/.test(disk)) return 'ticking a task was not saved: ' + disk.slice(0, 400);
        await wait('activity', () => $('.activity') && $('.activity').innerText.includes('Completed “Get at least three quotes”'));

        click(await wait('document link', () => [...document.querySelectorAll('.doc-item')].find((b) => b.innerText.includes('Request form'))));
        const pm = await wait('editor', () => $('.ProseMirror[contenteditable="true"]'));
        await wait('form text', () => pm.innerText.includes('zebra laptops'));
        // The window is hidden, so focus can be slow to arrive (on Windows especially): type until the editor has it.
        for (let i = 0; i < 5 && !pm.innerText.includes('typed in the app'); i++) {
          pm.focus();
          const sel = getSelection(); sel.selectAllChildren(pm); sel.collapseToEnd();
          document.execCommand('insertText', false, ' typed in the app');
          await new Promise((r) => setTimeout(r, 200));
        }
        if (!pm.innerText.includes('typed in the app')) return 'could not type into the editor';
        disk = '';
        for (let t = 0; t < 10000 && !disk.includes('typed in the app'); t += 100) {
          await new Promise((r) => setTimeout(r, 100));
          disk = (await window.workwell.read('${dir}/Request form.md')).content;
        }
        if (!disk.includes('typed in the app')) return 'typing was not saved (' + ($('.topbar .chip') ? $('.topbar .chip').innerText : 'no status') + (\$('.toast') ? ': ' + $('.toast').innerText : '') + ')';
        await wait('saved label', () => text().includes('Saved'));
        click(await wait('back to workflow', () => $('.crumbs.link-btn')));
        await wait('workflow page again', () => $('.stepper'));

        click(rail('Templates'));
        click(await wait('template tile', () => $('[data-template] .tile-main')));
        await wait('template editor', () => [...document.querySelectorAll('.stage-name')].some((i) => i.value === 'Approval'));

        click(rail('Org chart'));
        await wait('org chart', () => [...document.querySelectorAll('.oc-name')].some((b) => b.innerText === 'Purchasing') && text().includes('Jane Doe'));

        click(rail('SOPs'));
        click(await wait('SOP in tree', () => $('[title="SOPs/Procurement.md"]')));
        await wait('SOP open', () => $('.ProseMirror') && $('.ProseMirror').innerText.includes('How we buy goods'));

        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }));
        const input = await wait('search box', () => $('.search-dialog input'));
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'zebra');
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await wait('search result', () => $('.results') && $('.results').innerText.includes('Request form'));
        return 'ok';
      } catch (e) { return 'ui: ' + e.message; }
    })()`,
    true,
  )) as string;
  if (result !== 'ok') throw new Error(result);
  if (!service.index.search('typed').length) throw new Error('the index did not pick up the edit');
}
