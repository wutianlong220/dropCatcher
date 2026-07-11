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
    const a = queue.shift();  // process 'a'
    queue.enqueueChildren(['a1', 'a2'], a.depth);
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
    queue.enqueueChildren(['SEO', 'new'], 0);  // depth 0 children
    // 'SEO' deduped (normalizes to 'seo' which is in visited), 'new' added
    // size: 2 seeds + 1 new = 3
    expect(queue.size()).toBe(3);
  });

  it('propagates root seed through BFS depth', () => {
    queue.init(['seo']);
    expect(queue.peek().root).toBe('seo');  // seed carries itself as root
    const seo = queue.shift();
    expect(seo.root).toBe('seo');

    queue.enqueueChildren(['seoul weather', 'seo tools'], seo.depth, seo.root);
    const child = queue.shift();
    expect(child.keyword).toBe('seoul weather');
    expect(child.depth).toBe(1);
    expect(child.root).toBe('seo');  // root preserved from seed

    // deeper level: grandchild must still trace back to the original seed
    queue.enqueueChildren(['seoul weather forecast'], child.depth, child.root);
    // queue now: [seo tools(d1), seoul weather forecast(d2)] — discard seo tools first
    queue.shift();
    const grandchild = queue.shift();  // seoul weather forecast
    expect(grandchild.keyword).toBe('seoul weather forecast');
    expect(grandchild.depth).toBe(2);
    expect(grandchild.root).toBe('seo');
  });
});