'use client';

import { useCallback, useEffect, useState } from 'react';
import { subProjectApi, type SubProjectMaster } from '@/lib/masters';
import { listRisks, riskCategoryApi, type Risk, type RiskCategory } from '@/lib/risks';
import { listMeetings, listStakeholders, type Meeting, type Stakeholder } from '@/lib/stakeholders';
import { tasksApi, type Task } from '@/lib/tasks';

/** リスクと、選択肢に使うマスタ・タスクを読む。 */
export function useRiskBoardData(projectId: string) {
  const [risks, setRisks] = useState<Risk[]>([]);
  const [categories, setCategories] = useState<RiskCategory[]>([]);
  const [subProjects, setSubProjects] = useState<SubProjectMaster[]>([]);
  const [stakeholders, setStakeholders] = useState<Stakeholder[]>([]);
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setError(null);
    try {
      const [rs, cats, subs, shs, mts, taskRes] = await Promise.all([
        listRisks(projectId),
        riskCategoryApi.list(projectId),
        subProjectApi.list(projectId),
        listStakeholders(projectId),
        listMeetings(projectId),
        tasksApi.list(projectId),
      ]);
      setRisks(rs);
      setCategories(cats);
      setSubProjects(subs);
      setStakeholders(shs);
      setMeetings(mts);
      setTasks(taskRes.tasks ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : '読込に失敗しました');
    }
  }, [projectId]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      await reload();
      if (!cancelled) setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [reload]);

  return {
    risks,
    categories,
    subProjects,
    stakeholders,
    meetings,
    tasks,
    loading,
    error,
    reload,
    setRisks,
    setCategories,
    setTasks,
  };
}
