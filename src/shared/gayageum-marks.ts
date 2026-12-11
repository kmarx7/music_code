/**
 * The gayageum marks as drawn: SVG path data in a 16×16 box (0,0 top left), strokes only, and a description of the
 * shape for buttons and screen readers. Shared by the staff renderer and the editor's mark buttons.
 */
export type GayageumMarkId = "gy-cup-stem" | "gy-arch-stem" | "gy-chi" | "gy-circle-stem" | "gy-cross" | "gy-wave";

/** The place left to choose a mark: a question mark in a dashed ring (never printed as a real mark). */
export const PENDING_MARK = { id: "gy-pending", label: "고를 자리", path: "M5.9 6.3Q6 4 8 4Q10.2 4 10.2 6Q10.2 7.5 8 8.4V9.8M8 12V12.1", ring: true } as const;

/** In the order of the editor's buttons, with the names players use (2026-12-09, the user's words). */
export const GAYAGEUM_MARKS: readonly { id: GayageumMarkId; label: string; path: string }[] = [
  { id: "gy-cross", label: "엑스", path: "M4.5 5.5 11.5 12.5M11.5 5.5 4.5 12.5" },
  { id: "gy-wave", label: "농현", path: "M1 10Q3 6 5 10T9 10T13 10T17 10" },
  // Shapes traced against the printed marks (16쪽, 2026-12-09). 누르기: a short bar in the middle of the curve.
  { id: "gy-arch-stem", label: "누르기(⌒)", path: "M1.5 12C2.3 4.6 13.7 4.6 14.5 12M8 6.4V10.2" },
  { id: "gy-cup-stem", label: "누르기(⌣)", path: "M1.5 3.8Q8 11.8 14.5 3.8M8 4.6V11" },
  { id: "gy-chi", label: "전성", path: "M3.2 5.8L12.6 4.7M8.5 2 6.9 9.8Q9.7 7.1 12.2 8.5Q14.4 10.5 12.1 12.8Q10 14.4 6.2 13.6" },
  { id: "gy-circle-stem", label: "튕기기", path: "M8 4V8.2M8 8.2A2.7 2.7 0 1 0 8 13.6A2.7 2.7 0 1 0 8 8.2" },
];
