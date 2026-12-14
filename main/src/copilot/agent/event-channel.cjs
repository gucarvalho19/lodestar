'use strict';

// Push-based async iterator. The producer calls push()/close(); the consumer
// iterates with for-await. If the consumer stops early (break/return), the
// onReturn callback runs so the producer can stop its work.
function createEventChannel({ onReturn } = {}) {
  const queue = [];
  const waiters = [];
  let closed = false;
  let returned = false;

  function push(event) {
    if (closed) return false;
    const w = waiters.shift();
    if (w) w({ value: event, done: false });
    else queue.push(event);
    return true;
  }

  function close() {
    if (closed) return;
    closed = true;
    while (waiters.length) waiters.shift()({ value: undefined, done: true });
  }

  const iterator = {
    next() {
      if (queue.length) return Promise.resolve({ value: queue.shift(), done: false });
      if (closed) return Promise.resolve({ value: undefined, done: true });
      return new Promise((resolve) => waiters.push(resolve));
    },
    return() {
      if (!returned) {
        returned = true;
        queue.length = 0;
        close();
        try {
          onReturn?.();
        } catch {
          /* producer cleanup must not break the consumer */
        }
      }
      return Promise.resolve({ value: undefined, done: true });
    },
    [Symbol.asyncIterator]() {
      return this;
    },
  };

  return { push, close, iterator, get closed() { return closed; } };
}

module.exports = { createEventChannel };
