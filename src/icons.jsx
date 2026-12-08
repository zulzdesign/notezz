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
  edit: ['M4 20h4L19 9l-4-4L4 16z', 'M13 7l4 4'],
  image: ['M4 5h16v14H4z', 'M4 16l5-5 4 4 2-2 5 5', 'M15 9.5a0.5 0.5 0 1 1 0 0.01'],
  thumb: ['M4 5h7v6H4z', 'M14 7h6', 'M14 10h4', 'M4 15h16', 'M4 19h12'],
  eyeOff: ['M3 3l18 18', 'M10.6 6.1A9.8 9.8 0 0 1 12 6c5 0 9 6 9 6a16 16 0 0 1-2.6 3.2', 'M6.6 7.6C4.4 9.1 3 12 3 12s4 6 9 6a8.6 8.6 0 0 0 4.4-1.2', 'M10 10a3 3 0 0 0 4 4'],
  cloudCheck: ['M7 18h10a4 4 0 0 0 0-8 6 6 0 0 0-11.5 1.5A3.3 3.3 0 0 0 7 18z', 'M9.5 13.5l2 2 3.5-3.5'],
  cloud: ['M7 18h10a4 4 0 0 0 0-8 6 6 0 0 0-11.5 1.5A3.3 3.3 0 0 0 7 18z'],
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
