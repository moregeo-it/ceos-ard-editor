/** A search text as matched: lower case, with whitespace as single spaces. */
export const normalizeQuery = (query) => query?.trim().replace(/\s+/g, ' ').toLowerCase() ?? '';

/**
 * The text of `element` in lower case with whitespace and line breaks as single spaces, as shown,
 * and for each character the text node and offset it comes from.
 */
function shownText(element) {
  let text = '';
  const positions = [];
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  const add = (char, node, offset) => {
    if (/\s/.test(char)) {
      if (text.endsWith(' ')) {
        return;
      }
      char = ' ';
    }
    // Lower case can turn one character into several, and then the offsets would shift
    const lower = char.toLowerCase();
    text += lower.length === 1 ? lower : char;
    positions.push([node, offset]);
  };
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === Node.TEXT_NODE) {
      for (let i = 0; i < node.data.length; i++) {
        add(node.data[i], node, i);
      }
    } else if (node.tagName === 'BR') {
      add(' ', node, 0);
    }
  }
  return { text, positions };
}

/**
 * Marks the matches of `query` in the text of `elements` as the highlight `name`, without changing
 * the elements, where the browser supports it. An empty `query` removes the highlight.
 */
export function highlightMatches(name, elements, query) {
  const highlights = globalThis.CSS?.highlights;
  if (!highlights) {
    return;
  }
  query = normalizeQuery(query);
  if (!query) {
    highlights.delete(name);
    return;
  }
  const ranges = [];
  for (const element of elements) {
    // Matches can span several text nodes, e.g. the segments of a path or formatted text
    const { text, positions } = shownText(element);
    for (let i = text.indexOf(query); i !== -1; i = text.indexOf(query, i + query.length)) {
      // A match never starts or ends with a space, so both ends are in text nodes
      const [endNode, endOffset] = positions[i + query.length - 1];
      const range = new Range();
      range.setStart(...positions[i]);
      range.setEnd(endNode, endOffset + 1);
      ranges.push(range);
    }
    // A match in a link's hidden URL marks the link
    for (const link of element.querySelectorAll('a[href]')) {
      if (link.getAttribute('href').toLowerCase().includes(query)) {
        const range = new Range();
        range.selectNodeContents(link);
        ranges.push(range);
      }
    }
  }
  highlights.set(name, new Highlight(...ranges));
}

export function clearHighlight(name) {
  globalThis.CSS?.highlights?.delete(name);
}
