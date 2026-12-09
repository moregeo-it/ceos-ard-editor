/** The text node and offset of a position in the joined text of `nodes`. */
function locate(nodes, offset, isEnd) {
  let found = nodes[0];
  for (const entry of nodes) {
    if (isEnd ? entry.start >= offset : entry.start > offset) {
      break;
    }
    found = entry;
  }
  return [found.node, offset - found.start];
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
  query = query?.trim().toLowerCase();
  if (!query) {
    highlights.delete(name);
    return;
  }
  const ranges = [];
  for (const element of elements) {
    // Matches can span several text nodes, e.g. the segments of a path or formatted text
    const nodes = [];
    let text = '';
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      nodes.push({ node, start: text.length });
      text += node.data;
    }
    const lower = text.toLowerCase();
    // Lower case can change the length of some characters, and then the offsets
    if (lower.length !== text.length) {
      continue;
    }
    for (let i = lower.indexOf(query); i !== -1; i = lower.indexOf(query, i + query.length)) {
      const range = new Range();
      range.setStart(...locate(nodes, i, false));
      range.setEnd(...locate(nodes, i + query.length, true));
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
