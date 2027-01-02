export type Files = Record<string,string>;
export type Entry = { key:string; version:number; release:number; author:string; at:string; title:string; published:boolean };
export type LabInfo = { name:string; latest:number; release:number; works:Entry[] };
export const windProject = '6b35ebb7845c43b120f6c9c8';
export const validFile = /^(?:[\w -]+\/)*[\w .-]+\.(?:gs|html|js|css|json|txt|svg)$/i;
export function validateFiles(files:Files) {
  const names=Object.keys(files);
  if (!files['Index.html']?.trim()) throw Error('Index.html is required.');
  if (names.length>200 || names.some(n=>n.length>150 || !validFile.test(n) || n.includes('..'))) throw Error('Use up to 200 files with valid names.');
  for (const text of Object.values(files)) {
    for (const match of text.matchAll(/<\?!=\s*include\(['"]([^'"]+)['"]\);?\s*\?>/g)) {
      const name=match[1];
      if (!Object.hasOwn(files,name) && !Object.hasOwn(files,name+'.html')) throw Error('Missing include: '+name);
    }
  }
}
export const starter:Files={
 'Index.html':`<!doctype html>
<html><head><meta charset="utf-8">
<?!= include('Styles'); ?>
</head><body>
<main>
  <small>LUNA ENGINEERING LAB</small>
  <h1>Experiment notebook</h1>
  <label>Objective<input id="goal" placeholder="What are you testing?"></label>
  <label>Measurements and observations<textarea id="notes" rows="12"></textarea></label>
  <p>Changes save automatically. Use the toolbar to name this file or open a teammate’s work.</p>
</main>
<?!= include('Notes.js'); ?>
</body></html>`,
 'Styles.html':`<style>
body{background:#f2f6fb;color:#142f53;font:16px system-ui;margin:0}
main{margin:5vh auto;width:min(86%,760px);background:white;border:1px solid #d8e2f0;border-radius:16px;padding:4%}
small{letter-spacing:.16em;color:#126fa5;font-weight:bold}
label{display:block;margin:24px 0;font-weight:600}
input,textarea{display:block;width:100%;box-sizing:border-box;border:1px solid #bccde0;border-radius:8px;padding:14px;margin-top:8px;font:inherit;font-weight:400}
p{color:#526984;font-size:14px}
</style>`,
 'Notes.js':`// Lab.state is restored before the page loads. Lab.save accepts a JSON object.
const goal = document.getElementById('goal');
const notes = document.getElementById('notes');
goal.value = Lab.state.goal || '';
notes.value = Lab.state.notes || '';
document.addEventListener('input', () => Lab.save({goal:goal.value, notes:notes.value}));`
};
