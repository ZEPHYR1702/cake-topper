import '@fontsource/pacifico';
import Module from 'manifold-3d';
import wasmUrl from 'manifold-3d/manifold.wasm?url';
import { parse, type Font } from 'opentype.js';
import defaultFont from '@fontsource/pacifico/files/pacifico-latin-400-normal.woff?url';
import { buildTopper, trackMemory } from './topper';

const $ = <T extends Element = HTMLInputElement>(id: string) => document.getElementById(id) as unknown as T;
const num = (id: string) => Number($(id).value);
const status = $<HTMLOutputElement>('status');

// side view of a cake, drawn over the lower part of the stick
function cake(x: number, y: number, w: number) {
  const n = Math.round(w / 16), step = w / n;
  let icing = `M${x} ${y}h${w}v12`;
  for (let i = n; i > 0; i--) icing += `q${-step / 2} ${i % 3 ? 10 : 20} ${-step} 0`;
  return `<rect class="sponge" x="${x}" y="${y}" width="${w}" height="50" rx="4"/>`
    + `<path class="icing" d="${icing}Z"/>`
    + `<rect class="plate" x="${x - 8}" y="${y + 50}" width="${w + 16}" height="4" rx="2"/>`;
}

async function start() {
  const wasm = await Module({ locateFile: () => wasmUrl });
  wasm.setup();
  const sweep = trackMemory(wasm);
  let timer = 0;
  let font: Font = parse(await (await fetch(defaultFont)).arrayBuffer());
  let result: ReturnType<typeof buildTopper> | undefined;

  function update() {
    clearTimeout(timer);
    // a number box is empty while it is being retyped: wait for the value
    if ([...document.querySelectorAll<HTMLInputElement>('aside input[type=number]')].some(i => !i.value)) return;
    status.value = 'Working…';
    timer = window.setTimeout(() => {
      try {
        result = buildTopper(wasm, font, {
          text: $('text').value, width: Math.max(40, num('width')), bold: num('bold'),
          spacing: num('spacing'), overlap: num('overlap'), stagger: num('stagger'), stick: num('stick'), offset: num('offset'),
          shape: $('shape').value, side: $('side').value, shapeSize: Math.max(8, num('shapeSize')),
          nudge: num('nudge'), outline: $('outline').checked,
          sizes: [...document.querySelectorAll<HTMLInputElement>('#sizes input')].filter((_, i) => $('text').value.split('\n')[i]?.trim())
            .map(i => Math.max(20, Number(i.value))),
        });
        const { min, max } = result.shape.bounds();
        const w = max[0] - min[0], h = max[1] - min[1];
        const d = result.shape.toPolygons()
          .map(r => 'M' + r.map(([x, y]) => `${x} ${-y}`).join('L') + 'Z').join('');
        const svg = $<SVGSVGElement>('preview');
        const sink = Math.min(35, num('stick') * 0.5); // part of the stick inside the cake
        const cw = Math.max(w + 30, 170), cl = (min[0] + max[0] - cw) / 2, top = sink * -1 - min[1];
        svg.setAttribute('viewBox', `${cl - 14} ${-max[1] - 10} ${cw + 28} ${top + max[1] + 70}`);
        svg.innerHTML = `<path class="topper" fill-rule="evenodd" d="${d}"/>` + cake(cl, top, cw);
        status.value = `One piece, ${w.toFixed(0)} × ${h.toFixed(0)} mm. Joined ${result.joined} loose part(s).`;
      } catch (e) {
        result = undefined;
        status.value = (e as Error).message;
      } finally {
        sweep(result?.shape);
      }
    }, 250);
  }

  // One size box per non-empty line, keeping values already typed
  function syncSizes() {
    const box = $<HTMLDivElement>('sizes');
    const old = [...box.querySelectorAll('input')].map(i => i.value);
    box.replaceChildren(...$('text').value.split('\n').map((line, i) => {
      const label = document.createElement('label');
      label.textContent = `Size of “${line.trim()}” (%)`;
      const input = document.createElement('input');
      input.type = 'number';
      input.min = '20';
      input.step = '5';
      input.value = old[i] ?? '100';
      label.append(input);
      label.style.display = line.trim() ? '' : 'none';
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

  $('text').addEventListener('input', syncSizes);
  document.querySelector('aside')!.addEventListener('input', update);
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