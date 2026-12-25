// Where a chat's message list stands (lib/chatpanel.js). Only the maths, no DOM, so the tests
// can load it. All positions are px from the top of the list's content; view is the height of
// the visible part.

/**
 * Where the list rests so that a question and the start of its answer are in view: the question
 * at the top. When it is taller than half the view, its last lines, with the answer from halfway down.
 * @param {{ top: number, height: number }} question
 * @param {number} view
 */
export function restAt({ top, height }, view) {
  return height > view / 2 ? top + height - view / 2 : top;
}

/** The end of the chat; end is where its content ends. */
export const endAt = (end, view) => Math.max(0, end - view);

/** Where a chat opens: at its last question, or at the end when everything from there on fits. */
export function openAt(question, end, view) {
  return question ? Math.min(restAt(question, view), endAt(end, view)) : endAt(end, view);
}

/** The empty space needed below the content so that the list can rest at `rest`. */
export const spaceBelow = (rest, end, view) => Math.max(0, Math.ceil(rest + view - end));

/** Is there text below the visible part? textEnd: where the text ends, without empty space. A rounding error doesn't count. */
export const moreBelow = (textEnd, scrollTop, view) => textEnd - (scrollTop + view) > 2;

/** The index of the first box that is at least partly in view, or -1. boxes: { top, height }, in order. */
export const firstVisible = (boxes, scrollTop) => boxes.findIndex((b) => b.top + b.height > scrollTop + 1);
