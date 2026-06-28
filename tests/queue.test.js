import { describe, it, expect, beforeEach } from 'vitest';
import { TaskQueue } from '../lib/queue.js';
import { normalize } from '../lib/normalize.js';

describe('TaskQueue', () => {
  let queue;

  beforeEach(() => {
    queue = new TaskQueue(normalize, 3);
  });

  it('initializes with seed keywords at depth 0', () => {
    queue.init(['seo', 'tools']);
    expect(queue.size()).toBe(2);
    expect(queue.peek().depth).toBe(0);
  });

  it('shifts items in FIFO order (BFS)', () => {
    queue.init(['a', 'b', 'c']);
    expect(queue.shift().keyword).toBe('a');
    expect(queue.shift().keyword).toBe('b');
    expect(queue.shift().keyword).toBe('c');
  });

  it('enqueues children with depth+1', () => {
    queue.init(['a']);
    queue.shift();  // process 'a'
    queue.enqueueChildren(['a1', 'a2']);
    const next = queue.shift();
    expect(next.keyword).toBe('a1');
    expect(next.depth).toBe(1);
  });

  it('skips children beyond maxDepth', () => {
    queue.init(['a']);
    const a = queue.shift();
    a.depth = 3;  // simulate processing at depth 3
    queue.enqueueChildren(['a1'], a.depth);
    expect(queue.size()).toBe(0);
  });

  it('deduplicates by normalized text', () => {
    queue.init(['SEO Tools']);
    queue.shift();
    queue.enqueueChildren(['seo tools', 'SEO TOOLS', 'new keyword']);
    expect(queue.size()).toBe(1);  // only 'new keyword' added
  });

  it('deduplicates against initial seeds', () => {
    queue.init(['seo', 'tools']);
    queue.enqueueChildren(['SEO', 'new']);  // depth 0 children
    expect(queue.size()).toBe(2);  // 'SEO' deduped, 'new' added
  });
});