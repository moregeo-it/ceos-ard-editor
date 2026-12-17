// The styles that decide where text wraps and how wide it is
const COPIED = [
  'boxSizing',
  'width',
  'borderTopWidth',
  'borderRightWidth',
  'borderBottomWidth',
  'borderLeftWidth',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'fontStyle',
  'fontVariant',
  'fontWeight',
  'fontStretch',
  'fontSize',
  'fontFamily',
  'lineHeight',
  'letterSpacing',
  'wordSpacing',
  'textAlign',
  'textIndent',
  'textTransform',
  'tabSize',
  'wordBreak',
];

/**
 * Where a position in the text of an input or textarea is, relative to the field's border box.
 * Fields don't tell, so a hidden copy of the field's text is measured.
 * @param {HTMLInputElement|HTMLTextAreaElement} field
 * @param {number} position A position in `field.value`.
 * @returns {{left: number, top: number, height: number}}
 */
export function caretCoordinates(field, position) {
  const style = getComputedStyle(field);
  const mirror = document.createElement('div');
  for (const property of COPIED) {
    mirror.style[property] = style[property];
  }
  const multiline = field.nodeName === 'TEXTAREA';
  Object.assign(mirror.style, {
    position: 'absolute',
    visibility: 'hidden',
    top: '0',
    left: '-9999px',
    overflow: 'hidden',
    whiteSpace: multiline ? 'pre-wrap' : 'pre',
    overflowWrap: multiline ? 'break-word' : 'normal',
  });
  mirror.textContent = field.value.slice(0, position);
  const marker = document.createElement('span');
  // Some text, so that the marker has the height of a line
  marker.textContent = field.value.slice(position) || '.';
  mirror.append(marker);
  document.body.append(mirror);
  try {
    const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.2;
    return {
      // The offsets are inside the border
      left: marker.offsetLeft + parseFloat(style.borderLeftWidth) - field.scrollLeft,
      top: marker.offsetTop + parseFloat(style.borderTopWidth) - field.scrollTop,
      height: lineHeight,
    };
  } finally {
    mirror.remove();
  }
}
