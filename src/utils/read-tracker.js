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
      visible =
        entry.isIntersecting &&
        (entry.intersectionRatio >= 0.5 || entry.intersectionRect.height >= 120);
      start();
    },
    { threshold: [0, 0.1, 0.25, 0.5] },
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
