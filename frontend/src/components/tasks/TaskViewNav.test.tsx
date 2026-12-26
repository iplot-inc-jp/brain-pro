import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { TaskViewNav } from './TaskViewNav';

afterEach(cleanup);

describe('TaskViewNav', () => {
  it('タスクの4つの見方へ移れ、いま見ているものが分かる', () => {
    render(<TaskViewNav projectId="p1" current="board" />);
    const links = screen.getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href'), a.getAttribute('aria-current')]);
    expect(links).toEqual([
      ['一覧', '/dashboard/projects/p1/tasks', null],
      ['ボード', '/dashboard/projects/p1/tasks?view=board', 'page'],
      ['ガント', '/dashboard/projects/p1/tasks/gantt', null],
      ['アジャイル', '/dashboard/projects/p1/tasks/agile', null],
    ]);
  });
});
