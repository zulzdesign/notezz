import { memo } from 'react';
import { strokePath, strokeWidth, fontSize } from './geometry';

export const SketchElement = memo(function SketchElement({ el }) {
  switch (el.type) {
    case 'pen':
      return <path d={strokePath(el)} fill={el.color} />;
    case 'hl':
      return <path d={strokePath(el)} fill={el.color} opacity={0.3} />;
    case 'line':
    case 'arrow': {
      const sw = strokeWidth(el);
      const a = Math.atan2(el.y2 - el.y1, el.x2 - el.x1);
      const len = 10 + sw * 2;
      const head =
        el.type === 'arrow'
          ? `M${el.x2 - len * Math.cos(a - 0.5)} ${el.y2 - len * Math.sin(a - 0.5)} L${el.x2} ${el.y2} L${
              el.x2 - len * Math.cos(a + 0.5)
            } ${el.y2 - len * Math.sin(a + 0.5)}`
          : '';
      return (
        <path
          d={`M${el.x1} ${el.y1} L${el.x2} ${el.y2} ${head}`}
          fill="none"
          stroke={el.color}
          strokeWidth={sw}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      );
    }
    case 'rect':
      return (
        <rect
          x={Math.min(el.x1, el.x2)}
          y={Math.min(el.y1, el.y2)}
          width={Math.abs(el.x2 - el.x1)}
          height={Math.abs(el.y2 - el.y1)}
          rx={4}
          fill="none"
          stroke={el.color}
          strokeWidth={strokeWidth(el)}
        />
      );
    case 'ellipse':
      return (
        <ellipse
          cx={(el.x1 + el.x2) / 2}
          cy={(el.y1 + el.y2) / 2}
          rx={Math.abs(el.x2 - el.x1) / 2}
          ry={Math.abs(el.y2 - el.y1) / 2}
          fill="none"
          stroke={el.color}
          strokeWidth={strokeWidth(el)}
        />
      );
    case 'text':
      return (
        <text x={el.x} y={el.y} fill={el.color} fontSize={fontSize(el)} fontFamily="Caveat, cursive">
          {el.text}
        </text>
      );
    default:
      return null;
  }
});

export function SketchElements({ elements }) {
  return elements.map((el, i) => <SketchElement key={i} el={el} />);
}
