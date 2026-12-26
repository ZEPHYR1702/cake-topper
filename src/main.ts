import Module from 'manifold-3d';
import wasmUrl from 'manifold-3d/manifold.wasm?url';
import { parse, type Font } from 'opentype.js';
import defaultFont from '@fontsource/pacifico/files/pacifico-latin-400-normal.woff?url';
import { buildTopper } from './topper';
 
const $ = <T extends Element = HTMLInputElement>(id: string) => document.getElementById(id) as unknown as T;
const num = (id: string) => Number($(id).value);
const status = $<HTMLOutputElement>('status');
 
async function start() {
  const wasm = await Module({ locateFile: () => wasmUrl });
  wasm.setup();
  let font: Font = parse(await (await fetch(defaultFont)).arrayBuffer());
  let result: ReturnType<typeof buildTopper> | undefined;
 
  function update() {
    status.value = 'Working…';
    setTimeout(() => {
      try {
        result = buildTopper(wasm, font, {
          text: $('text').value, width: num('width'), bold: num('bold'),
          spacing: num('spacing'), overlap: num('overlap'), stagger: num('stagger'), stick: num('stick'), offset: num('offset'),
          shape: $('shape').value, side: $('side').value, shapeSize: num('shapeSize'),
          nudge: num('nudge'), outline: $('outline').checked,
          sizes: [...document.querySelectorAll<HTMLInputElement>('#sizes input')].map(i => Number(i.value)),
        });
        const { min, max } = result.shape.bounds();
        const w = max[0] - min[0], h = max[1] - min[1];
        const d = result.shape.toPolygons()
          .map(r => 'M' + r.map(([x, y]) => `${x} ${-y}`).join('L') + 'Z').join('');
        const svg = $<SVGSVGElement>('preview');
        svg.setAttribute('viewBox', `${min[0] - 5} ${-max[1] - 5} ${w + 10} ${h + 10}`);
        svg.innerHTML = `<path fill-rule="evenodd" d="${d}"/>`;
        status.value = `One piece, ${w.toFixed(0)} × ${h.toFixed(0)} mm. Joined ${result.joined} loose part(s).`;
      } catch (e) {
        result = undefined;
        status.value = (e as Error).message;
      }
    }, 20);
  }
 
  // One size box per non-empty line, keeping values already typed
  function syncSizes() {
    const box = $<HTMLDivElement>('sizes');
    const old = [...box.querySelectorAll('input')].map(i => i.value);
    box.replaceChildren(...$('text').value.split('\n').filter(l => l.trim()).map((line, i) => {
      const label = document.createElement('label');
      label.textContent = `Size of “${line.trim()}” (%)`;
      const input = document.createElement('input');
      input.type = 'number';
      input.min = '20';
      input.step = '5';
      input.value = old[i] ?? '100';
      label.append(input);
      return label;
    }));
  }
 
  function download() {
    if (!result) return;
    const mesh = result.shape.extrude(num('thick')).getMesh();
    const tris = mesh.triVerts.length / 3;
    const view = new DataView(new ArrayBuffer(84 + tris * 50)); // binary STL
    view.setUint32(80, tris, true);
    for (let t = 0; t < tris; t++)
      for (let c = 0; c < 3; c++) {
        const v = mesh.triVerts[t * 3 + c] * mesh.numProp;
        for (let a = 0; a < 3; a++)
          view.setFloat32(84 + t * 50 + 12 + c * 12 + a * 4, mesh.vertProperties[v + a], true);
      }
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([view.buffer]));
    link.download = 'cake-topper.stl';
    link.click();
    URL.revokeObjectURL(link.href);
  }
 
  $('text').addEventListener('change', syncSizes);
  document.querySelector('aside')!.addEventListener('change', update);
  syncSizes();
  $('font').addEventListener('change', async () => {
    const file = $('font').files?.[0];
    if (!file) return;
    try { font = parse(await file.arrayBuffer()); update(); }
    catch { status.value = 'That font could not be read. Try a .ttf file.'; }
  });
  $('download').addEventListener('click', download);
  update();
}
 
start().catch(e => { status.value = String(e); });
 