import { Injectable } from '@nestjs/common';
import { parseJstDay } from '../../../domain';
import { GetTasksUseCase } from './get-tasks.use-case';
import { checkTaskDates, milestonesOf, type Milestone, type PlannedTask } from './task-dates';

export interface CheckTaskDatesOutput {
  /** 渡した順に、1件ごとの問題（なければ空） */
  warnings: string[][];
  milestones: Milestone[];
}

/** これから入れる日付を、いまの全体の日程と見比べる。保存はしない。 */
@Injectable()
export class CheckTaskDatesUseCase {
  constructor(private readonly getTasks: GetTasksUseCase) {}

  async execute(input: { userId: string; projectId: string; tasks: PlannedTask[] }): Promise<CheckTaskDatesOutput> {
    const { tasks } = await this.getTasks.execute(input);
    const today = parseJstDay(new Date().toISOString())!;
    return { warnings: checkTaskDates(input.tasks, tasks, today), milestones: milestonesOf(tasks) };
  }
}
