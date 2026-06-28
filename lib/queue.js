export class TaskQueue {
  constructor(normalizeFn, maxDepth) {
    this.normalize = normalizeFn;
    this.maxDepth = maxDepth;
    this.queue = [];
    this.visited = new Set();
  }

  init(keywords) {
    this.queue = [];
    this.visited = new Set();
    for (const kw of keywords) {
      const norm = this.normalize(kw);
      if (!this.visited.has(norm)) {
        this.visited.add(norm);
        this.queue.push({ keyword: kw, depth: 0 });
      }
    }
  }

  size() {
    return this.queue.length;
  }

  isEmpty() {
    return this.queue.length === 0;
  }

  shift() {
    return this.queue.shift();
  }

  peek() {
    return this.queue[0];
  }

  enqueueChildren(childKeywords, parentDepth = 0) {
    const childDepth = parentDepth + 1;
    if (childDepth > this.maxDepth) return;

    for (const child of childKeywords) {
      const norm = this.normalize(child);
      if (this.visited.has(norm)) {
        // 命中 visited：从 queue 中移除对应项（新词隐式替换旧词）
        const idx = this.queue.findIndex(
          item => this.normalize(item.keyword) === norm
        );
        if (idx !== -1) {
          this.queue.splice(idx, 1);
        }
      } else {
        this.visited.add(norm);
        this.queue.push({ keyword: child, depth: childDepth });
      }
    }
  }
}