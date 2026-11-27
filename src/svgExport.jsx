// Turn a sketch into a standalone .svg file so any Markdown app can show it.
import { renderToStaticMarkup } from 'react-dom/server';
import { SketchElements } from './SketchView';
import { fitViewBox } from './geometry';

export function sketchToSvg(elements) {
  const vb = fitViewBox(elements);
  const [, , w, h] = vb.split(' ').map(Number);
  const markup = renderToStaticMarkup(
    <svg xmlns="http://www.w3.org/2000/svg" viewBox={vb} width={Math.round(w)} height={Math.round(h)}>
      <style>{"text{font-family:Caveat,'Segoe Print','Bradley Hand',cursive}"}</style>
      <SketchElements elements={elements} />
    </svg>,
  );
  return '<?xml version="1.0" encoding="UTF-8"?>\n' + markup + '\n';
}
