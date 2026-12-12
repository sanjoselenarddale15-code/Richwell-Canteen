"use strict";
/* ============================================================================
   Richwell Canteen - data structures module
   Course CC 113b, Data Structures and Algorithms Analysis

   CO1: implement abstract data types (stack, queue, priority queue, set, map)
   CO2: compare implementations and argue their costs

   Every class below is one abstract data type. Each method has its cost as a
   comment, so the class can be reviewed against the lecture notes.
   ============================================================================ */

/** Stack (LIFO). Used for the audit trail of order changes (newest first).
 *  push / pop / peek: O(1). toArray / keepLast: O(n). */
class Stack {
  #items = [];

  push(value) { this.#items.push(value); return this; }        // O(1)
  pop() { return this.#items.pop(); }                          // O(1)
  peek() { return this.#items[this.#items.length - 1]; }       // O(1)
  get size() { return this.#items.length; }                    // O(1)
  isEmpty() { return this.#items.length === 0; }               // O(1)

  toArray() { return this.#items.slice(); }                    // O(n)

  /** Keep only the newest n entries (bounded history). */
  keepLast(n) {                                                // O(n), rare
    if (this.#items.length > n) this.#items.splice(0, this.#items.length - n);
    return this;
  }
}

/** Queue (FIFO). Used for the payment line: the person who waited longest
 *  is served first. Array with a head index gives O(1) amortised dequeue,
 *  where a plain array shift() would be O(n) because every item moves. */
class Queue {
  #items = [];
  #head = 0;

  enqueue(value) { this.#items.push(value); return this; }     // O(1) amortised
  dequeue() {                                                  // O(1) amortised
    if (this.#head >= this.#items.length) return undefined;
    const value = this.#items[this.#head++];
    if (this.#head > 32 && this.#head * 2 >= this.#items.length) {
      this.#items = this.#items.slice(this.#head);
      this.#head = 0;
    }
    return value;
  }
  front() { return this.#items[this.#head]; }                  // O(1)
  get size() { return this.#items.length - this.#head; }        // O(1)
  isEmpty() { return this.size === 0; }                         // O(1)
  toArray() { return this.#items.slice(this.#head); }           // O(n)
}

/** Priority queue (binary min-heap). Used for the kitchen line: rush orders
 *  come first, then the oldest order. push / pop: O(log n), peek: O(1),
 *  building it from n orders: O(n log n). A sorted array would make every
 *  insert O(n), so the heap is the cheaper choice when orders keep arriving. */
class PriorityQueue {
  #heap = [];
  #compare;

  /** compare(a, b) < 0 means a is served before b. */
  constructor(compare = (a, b) => a - b) {
    this.#compare = compare;
  }

  get size() { return this.#heap.length; }
  isEmpty() { return this.#heap.length === 0; }
  peek() { return this.#heap[0]; }                             // O(1)

  push(value) {                                                // O(log n)
    const h = this.#heap;
    h.push(value);
    let i = h.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.#compare(h[i], h[parent]) >= 0) break;
      [h[i], h[parent]] = [h[parent], h[i]];
      i = parent;
    }
    return this;
  }

  pop() {                                                      // O(log n)
    const h = this.#heap;
    if (!h.length) return undefined;
    const top = h[0];
    const last = h.pop();
    if (h.length) { h[0] = last; this.#siftDown(0); }
    return top;
  }

  #siftDown(i) {
    const h = this.#heap, n = h.length;
    for (;;) {
      const left = 2 * i + 1, right = left + 1;
      let smallest = i;
      if (left < n && this.#compare(h[left], h[smallest]) < 0) smallest = left;
      if (right < n && this.#compare(h[right], h[smallest]) < 0) smallest = right;
      if (smallest === i) return;
      [h[i], h[smallest]] = [h[smallest], h[i]];
      i = smallest;
    }
  }

  /** Copy out in service order without destroying the queue. O(n log n). */
  toSortedArray() {
    const copy = new PriorityQueue(this.#compare);
    this.#heap.forEach(v => copy.push(v));
    const out = [];
    while (!copy.isEmpty()) out.push(copy.pop());
    return out;
  }
}

/** Set of unique strings (ids). Used to reject duplicate Student IDs.
 *  add / has: O(1) average. A nested loop over the list would be O(n^2). */
class IdSet {
  #set = new Set();

  add(value) { this.#set.add(String(value)); return this; }     // O(1)
  has(value) { return this.#set.has(String(value)); }           // O(1)
  get size() { return this.#set.size; }                         // O(1)
  toArray() { return [...this.#set]; }                          // O(n)
}

/** Map-backed catalog: product id -> product, plus a category index.
 *  get / has: O(1) average. Searching the menu array each time would be O(n).
 *  The category index turns "show one category" from O(n) scanning into a
 *  direct lookup of a small group. */
class CatalogMap {
  #byId = new Map();
  #byCategory = new Map();

  constructor(items = []) {
    items.forEach(item => this.add(item));
  }

  add(item) {                                                   // O(1)
    if (!item || item.id == null) return this;
    const id = String(item.id);
    this.#byId.set(id, item);
    const category = item.category || "uncategorised";
    if (!this.#byCategory.has(category)) this.#byCategory.set(category, new Map());
    this.#byCategory.get(category).set(id, item);
    return this;
  }

  get(id) { return this.#byId.get(String(id)); }                 // O(1)
  has(id) { return this.#byId.has(String(id)); }                 // O(1)
  get size() { return this.#byId.size; }                         // O(1)
  values() { return [...this.#byId.values()]; }                  // O(n)
  categories() { return [...this.#byCategory.keys()]; }          // O(k)
  byCategory(category) {                                         // O(m) for m items in that category
    return [...(this.#byCategory.get(category)?.values() || [])];
  }
}

module.exports = { Stack, Queue, PriorityQueue, IdSet, CatalogMap };
