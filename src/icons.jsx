// Stroke icons (24px grid). <Icon name="pen" />
const PATHS = {
  pen: ['M4 20l4-1 11-11-3-3L5 16z', 'M14 6l3 3'],
  hl: ['M9 14l-5 6h6l2-2', 'M9 14l8-9 3 3-9 8z'],
  eraser: ['M3 16l8-8 7 7-4 4H6z', 'M14 19h7'],
  select: ['M6 4l12 7-5.5 1.5L10 18z'],
  line: ['M5 19L19 5'],
  arrow: ['M5 19L19 5', 'M10 5h9v9'],
  rect: ['M4 6h16v12H4z'],
  ellipse: ['M20 12a8 6 0 1 1-16 0a8 6 0 1 1 16 0'],
  text: ['M5 6h14', 'M12 6v13'],
  undo: ['M9 14L4 9l5-5', 'M4 9h10a6 6 0 010 12h-3'],
  redo: ['M15 14l5-5-5-5', 'M20 9H10a6 6 0 000 12h3'],
  trash: ['M4 7h16', 'M9 7V4h6v3', 'M6 7l1 13h10l1-13'],
  close: ['M6 6l12 12', 'M18 6L6 18'],
  plus: ['M12 5v14', 'M5 12h14'],
  search: ['M11 5a6 6 0 1 1 0 12a6 6 0 1 1 0-12', 'M20 20l-4.5-4.5'],
  sidebar: ['M3 4h18v16H3z', 'M9 4v16'],
  insert: ['M12 4v10', 'M7 9l5 5 5-5', 'M5 20h14'],
  check: ['M5 12l5 5 9-10'],
};

export function Icon({ name, size = 20 }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {PATHS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
