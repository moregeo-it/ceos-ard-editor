// How long something must be in view to count as read
const READ_DELAY = 1000;

/**
 * Call `onRead` once the element was in view for a moment while the page was visible: half of it,
 * or 120 pixels of a tall one. Returns `restart`, for when it needs reading again while in view,
 * and `stop`.
 */
export function trackReading(element, onRead) {
  let visible = false;
  let timer = null;
  const start = () => {
    clearTimeout(timer);
    if (visible && document.visibilityState === 'visible') {
      timer = setTimeout(() => visible && onRead(), READ_DELAY);
    }
  };
  const observer = new IntersectionObserver(
    ([entry]) => {
      const shown =
        entry.isIntersecting &&
        (entry.intersectionRatio >= 0.5 || entry.intersectionRect.height >= 120);
      // Scrolling within a shown element doesn't start the wait again
      if (shown !== visible) {
        visible = shown;
        start();
      }
    },
    // The small ones tell when 120 pixels of a very tall element are in view
    { threshold: [0, 0.01, 0.02, 0.05, 0.1, 0.25, 0.5] },
  );
  observer.observe(element);
  document.addEventListener('visibilitychange', start);
  return {
    restart: start,
    stop() {
      clearTimeout(timer);
      observer.disconnect();
      document.removeEventListener('visibilitychange', start);
    },
  };
}
