import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../persistence/prisma/prisma.service';
import { DELETED_MARKS } from '../persistence/prisma/soft-delete';
import { SECTIONS } from '../services/project-bundle.service';
import { TaskWebhookService, type TaskWebhookSnapshot } from '../services/task-webhook.service';
import { diffSnapshots, isTyping, mergeChanges, planRestore, type Direction, type RestorePlan, type Row, type RowChange } from './changes';
import { chooseGoTo, chooseRedo, chooseUndo, scopeOf, visibleOn, type HistoryTarget } from './choose';
import { deletionOf, forgetDeleted, keepDeleted } from './deleted';
import { describeChanges } from './describe';
import { isDiagram, isPartial } from './diagrams';
import { followNames } from './names';
import { combine, nameIn, readArea, readCurrent, readDependents, readDiagram, readSame, type Reading } from './read';
import { areaOf, type HistoryRoute } from './routes';
import { columnsOf, modelFields, referencesOf, table, type Db } from './schema';
import { touchesOf } from './touches';
import { dropMissingReferences, keepFiles, returnFiles, writePlan } from './write';

/** 図1枚・分野1つごとに残す操作の数 */
const KEEP = 200;
/** 前の操作の終わりからこの時間までに始まったリクエストは、同じ操作の続きとみなす */
const SAME_ACTION_MS = 400;
/** 文章を書き足しているあいだは、この間隔までを1つの操作にまとめる */
const TYPING_MS = 8_000;
/** これより大きい変更は残さない（1回で何千行も入れ替える取り込みなど） */
const MAX_BYTES = 8_000_000;

export interface Actor {
  id: string;
  viaApi: boolean;
}
export interface Place {
  kind: string;
  projectId: string;
  targetId: string;
}
export interface Recording {
  place: Place;
  before: Reading;
  startedAt: Date;
  after: () => Promise<Reading>;
  /** 無くなった行を、削除した行として残さない */
  merges?: boolean;
}
export interface HistoryView {
  projectId: string;
  targets: HistoryTarget[];
}
export interface RestoreResult {
  direction: Direction;
  label: string;
  count: number;
  /** そのあとほかの人が変えていたため、触らずに残した項目の数 */
  kept: number;
}

/** 本人が選んだ行ではなく、後始末で一緒に消える行。残すと、AI が「人が不要と判断した」と読んでしまう */
const SWEPT: Record<string, string[]> = { KNOWLEDGE_DOCUMENT: ['knowledgeNode', 'knowledgeRelation'] };

/** 図の部品 → どの図のものか */
const OWNER: Record<string, string> = {
  dfdNode: 'diagramId',
  dfdFlow: 'diagramId',
  dfdAnnotation: 'diagramId',
  flowNode: 'flowId',
  flowEdge: 'flowId',
};
/** ファイルを付けられる箱 */
const NODES: Record<string, { model: string; kind: string }> = {
  FLOW_NODE: { model: 'flowNode', kind: 'FLOW' },
  FLOW_EDGE: { model: 'flowEdge', kind: 'FLOW' },
  DFD_NODE: { model: 'dfdNode', kind: 'DFD' },
  DATA_OBJECT: { model: 'dataObject', kind: 'DATA_MODEL' },
};

@Injectable()
export class OperationHistoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly taskWebhook: TaskWebhookService,
  ) {}

  // ===== 記録 =====

  /** 変更の前に呼ぶ。どのプロジェクトのものか分からなければ null */
  async begin(route: HistoryRoute, body: Record<string, unknown>): Promise<Recording | null> {
    const recording = await this.read(route, body);
    return recording && route.merges ? { ...recording, merges: true } : recording;
  }

  private async read(route: HistoryRoute, body: Record<string, unknown>): Promise<Recording | null> {
    const startedAt = new Date();
    // 描画ボードの中身は大きく、描いている間ずっと保存される。中の操作は、ボードの側が戻す
    if (route.kind === 'IMAGE_BOARD' && body.scene !== undefined) return null;
    const place = await this.locate(route, body);
    if (!place) return null;
    const db = this.prisma;
    const { kind, projectId } = place;

    if (isDiagram(kind) && !route.models) {
      // ナレッジグラフは行が多い。1つを直すだけのときは、その行だけを見る
      const narrow =
        kind === 'KNOWLEDGE_GRAPH' && (route.find === 'knowledgeDocument' || body.positionX !== undefined) && !body.nodes
          ? { model: route.find, id: route.id }
          : undefined;
      const before = await readDiagram(db, kind, place, undefined, narrow);
      return { place, before, startedAt, after: () => readDiagram(db, kind, place, before.snapshot, narrow) };
    }

    const models = route.section
      ? (SECTIONS.find((section) => section.key === route.section)?.models ?? []).map((spec) => spec.model)
      : (route.models ?? []);
    if (models.length === 0) return null;
    const focus = ['project', 'body', 'self'].includes(route.find) ? [] : [route.id];
    const area = await readArea(db, models, projectId, focus);
    if (!route.removes) return { place, before: area, startedAt, after: () => readArea(db, models, projectId, focus, area) };

    const dependents = await readDependents(db, { [route.find]: focus });
    const before = { ...area, snapshot: combine(area.snapshot, dependents) };
    const row = area.snapshot[route.find]?.find(({ id }) => id === route.id);
    await keepFiles(db, [
      { model: route.find, id: route.id },
      ...(dependents.attachment ?? []).map(({ id }) => ({ model: 'attachment', id })),
      ...(typeof row?.attachmentId === 'string' ? [{ model: 'attachment', id: row.attachmentId }] : []),
    ]);
    return {
      place,
      before,
      startedAt,
      after: async () => {
        const [now, linked] = await Promise.all([readArea(db, models, projectId, focus, area), readSame(db, dependents, true)]);
        return { ...now, snapshot: combine(now.snapshot, linked) };
      },
    };
  }

  /** 変更が済んだあとに呼ぶ。何も変わっていなければ残さず false を返す */
  async finish(recording: Recording, actor: Actor): Promise<boolean> {
    const { place, before, merges, after: readAfter } = recording;
    const after = await readAfter();
    const changes = diffSnapshots(before.snapshot, after.snapshot).filter((change) => isOperation(place.kind, change));
    if (changes.length === 0) return false;
    const kept = await this.record(recording, after, changes, actor);
    if (!merges) await this.keepRows(place.kind, changes, actor);
    return kept;
  }

  /** 消えた行を、削除した行として残す。残せなくても、削除そのものと操作履歴は済んでいる */
  private async keepRows(kind: string, changes: RowChange[], actor: Actor): Promise<void> {
    const swept = new Set(SWEPT[kind]);
    const lost = changes.flatMap(({ model, id, before, after }) => (before && !after && !swept.has(model) ? [{ model, id, data: before }] : []));
    if (lost.length === 0) return;
    const made = changes.flatMap(({ model, before, after }) => (after && !before ? [{ model, data: after }] : []));
    try {
      await this.prisma.$transaction((db) => keepDeleted(db, lost, made, actor.viaApi ? null : actor.id));
    } catch (error) {
      console.error('[OperationHistory] failed to keep deleted rows:', error);
    }
  }

  private record({ place, before, startedAt }: Recording, after: Reading, changes: RowChange[], actor: Actor): Promise<boolean> {
    const names = new Map([...Array.from(after.names), ...Array.from(before.names)]);
    const touches = touchesOf(changes, [before.snapshot, after.snapshot]);

    return this.prisma.$transaction(async (db) => {
      await lock(db, place.projectId);
      const at = { projectId: place.projectId, kind: place.kind, targetId: place.targetId };
      // 戻したあとに新しい操作をしたら、やり直しは無くなる
      await db.operationRecord.deleteMany({ where: { ...at, undoneById: actor.id, NOT: { undoneAt: null } } });

      const last = await db.operationRecord.findFirst({ where: at, orderBy: { seq: 'desc' } });
      const earlier = (last?.changes ?? []) as unknown as RowChange[];
      const gap = last ? startedAt.getTime() - last.endedAt.getTime() : Infinity;
      const continues =
        last && !last.undoneAt && last.userId === actor.id && last.viaApi === actor.viaApi &&
        (gap < SAME_ACTION_MS || (gap < TYPING_MS && isTyping(earlier, changes)));
      const made = mergeChanges(changes, await followNames(db, place.projectId, changes));
      const all = continues ? mergeChanges(earlier, made) : made;
      if (continues && all.length === 0) {
        await db.operationRecord.delete({ where: { id: last.id } });
        return false;
      }
      const size = JSON.stringify(all).length;
      if (size > MAX_BYTES) {
        console.warn(`[OperationHistory] too large to keep: ${place.kind} ${size} chars`);
        return false;
      }
      const data = {
        scope: scopeOf(place.kind, all.filter((change) => !change.followed)),
        label: describeChanges(all.filter(isShown), names),
        changes: all as unknown as Prisma.InputJsonValue,
        touches: continues ? Array.from(new Set([...last.touches, ...touches])) : touches,
        endedAt: new Date(),
      };
      if (continues) {
        await db.operationRecord.update({ where: { id: last.id }, data });
        return true;
      }
      await db.operationRecord.create({ data: { ...at, userId: actor.id, viaApi: actor.viaApi, ...data } });
      await this.forgetOld(db, at);
      return true;
    });
  }

  private async forgetOld(db: Db, at: { projectId: string; kind: string; targetId: string }) {
    const old = await db.operationRecord.findMany({ where: at, orderBy: { seq: 'desc' }, skip: KEEP, select: { id: true } });
    if (old.length === 0) return;
    await db.operationRecord.deleteMany({ where: { id: { in: old.map(({ id }) => id) } } });
    // 残っているどの操作よりも前に消したファイルは、もう戻す先が無い
    const oldest = await db.operationRecord.findFirst({
      where: { projectId: at.projectId },
      orderBy: { seq: 'asc' },
      select: { createdAt: true },
    });
    if (oldest) await db.deletedFile.deleteMany({ where: { projectId: at.projectId, createdAt: { lt: new Date(oldest.createdAt.getTime() - 60_000) } } });
  }

  private async locate(route: HistoryRoute, body: Record<string, unknown>): Promise<Place | null> {
    const { find, id } = route;
    if (route.kind === 'ELEMENT') {
      const element: Record<string, unknown> | undefined =
        find === 'body' ? { ...body, projectId: id } : await this.first('diagramElement', id);
      const kind = { FLOW: 'FLOW', DFD: 'DFD', OBJECT_MAP: 'DATA_MODEL' }[String(element?.diagramKind)];
      return kind && typeof element?.diagramId === 'string'
        ? { kind, projectId: String(element.projectId), targetId: element.diagramId }
        : null;
    }
    if (route.kind === 'NODE_FILE') {
      const link = find === 'body' ? body : await this.first('nodeAttachment', id);
      const node = NODES[String(link?.nodeKind)];
      const box = node && (await this.first(node.model, link?.nodeId));
      const projectId = box && (await this.projectOf(node.model, box.id));
      if (!projectId) return null;
      return { kind: node.kind, projectId, targetId: OWNER[node.model] ? String(box[OWNER[node.model]]) : projectId };
    }

    const { kind } = route;
    if (!isDiagram(kind) || route.section) {
      const projectId =
        find === 'project' ? id
        : find !== 'body' ? await this.projectOf(find, id)
        : typeof body.projectId === 'string' ? body.projectId
        : await this.projectOf('column', body.columnId);
      return projectId ? { kind, projectId, targetId: projectId } : null;
    }
    if (kind === 'DATA_MODEL' || kind === 'KNOWLEDGE_GRAPH') {
      const projectId = find === 'self' ? id : await this.projectOf(find, id);
      return projectId ? { kind, projectId, targetId: projectId } : null;
    }
    if (kind === 'DFD' && (find === 'projectDfd' || find === 'flowDfd')) {
      const diagram = await this.prisma.dfdDiagram.findFirst({
        where: find === 'flowDfd' ? { flowId: id } : { projectId: id, flowId: null, isExtra: false },
        select: { id: true, projectId: true },
      });
      return diagram && { kind, projectId: diagram.projectId, targetId: diagram.id };
    }
    let targetId: unknown = id;
    if (find === 'flowNodeLink') targetId = (await this.first('flowNode', (await this.first(find, id))?.nodeId))?.flowId;
    else if (find !== 'self') targetId = (await this.first(find, id))?.[OWNER[find]];
    const diagram = await this.first(kind === 'DFD' ? 'dfdDiagram' : kind === 'FLOW' ? 'businessFlow' : 'issueTree', targetId);
    return diagram ? { kind, projectId: diagram.projectId as string, targetId: diagram.id } : null;
  }

  private async first(model: string, id: unknown): Promise<Row | undefined> {
    return typeof id === 'string' ? (await table(this.prisma, model).findMany({ where: { id }, take: 1 }))[0] : undefined;
  }

  private async projectOf(model: string, id: unknown): Promise<string | null> {
    if (typeof id !== 'string') return null;
    if (model === 'project') return id;
    const own = modelFields(model).some((field) => field.name === 'projectId');
    const parent = own ? null : referencesOf(model).find((reference) => !reference.optional);
    const key = own ? 'projectId' : parent?.key;
    if (!key) return null;
    const [row] = await table(this.prisma, model).findMany({ where: { id }, select: { id: true, [key]: true }, take: 1 });
    return own ? ((row?.projectId as string | undefined) ?? null) : this.projectOf(parent!.to, row?.[key]);
  }

  // ===== 一覧・戻す・やり直す =====

  async list({ projectId, targets }: HistoryView, userId: string) {
    const operations = await this.prisma.operationRecord.findMany({
      where: visibleOn(projectId, targets),
      orderBy: { seq: 'desc' },
      take: KEEP,
      select: { id: true, seq: true, kind: true, label: true, userId: true, viaApi: true, undoneAt: true, undoneById: true, createdAt: true },
    });
    const ids = Array.from(new Set(operations.flatMap((op) => op.userId ?? [])));
    const users = await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } });
    const nameOf = new Map(users.map((user) => [user.id, user.name?.trim() || user.email.split('@')[0]]));
    const brief = (op: { id: string; label: string } | null) => op && { id: op.id, label: op.label };
    return {
      operations: operations.map((op) => ({
        id: op.id,
        kind: op.kind,
        label: op.label,
        userName: (op.userId && nameOf.get(op.userId)) || '不明',
        mine: op.userId === userId,
        viaApi: op.viaApi,
        undone: op.undoneAt !== null,
        createdAt: op.createdAt,
      })),
      undo: brief(chooseUndo(operations, userId)),
      redo: brief(chooseRedo(operations, userId)),
    };
  }

  step(view: HistoryView, userId: string, direction: Direction): Promise<RestoreResult | null> {
    return this.restore(view, userId, (heads) => {
      const picked = direction === 'undo' ? chooseUndo(heads, userId) : chooseRedo(heads, userId);
      return picked && { direction, ids: [picked.id] };
    });
  }

  goTo(view: HistoryView, userId: string, operationId: string | null): Promise<RestoreResult | null> {
    return this.restore(view, userId, (heads) => {
      const picked = chooseGoTo(heads, operationId);
      if (!picked) throw new NotFoundException('この操作は、もう履歴にありません');
      return picked;
    });
  }

  /** 削除した行を、一緒に消えた行とつながりごと元に戻す。これも1つの操作として残す */
  async restoreDeleted(projectId: string, model: string, id: string, actor: Actor): Promise<{ place: Place; label: string }> {
    const { place, plan, label } = await this.writing(async (db) => {
      await lock(db, projectId);
      const lost = await deletionOf(db, projectId, model, id);
      const root = lost.find((change) => change.model === model && change.id === id)?.before;
      if (!root) throw new NotFoundException('削除済みの項目に見つかりません。すでに復元されている可能性があります。');
      const plan = await dropMissingReferences(db, planRestore(lost, await readCurrent(db, lost), 'undo'));
      if (!plan.create.some((row) => row.model === model && row.id === id)) {
        throw new ConflictException('この項目が入っていた図や表が削除されています。先にそちらを復元してください。');
      }
      await forgetDeleted(db, plan.create);
      await writePlan(db, plan);
      await returnFiles(db, plan.create);

      const place = {
        projectId,
        ...(model === 'issueNode' ? { kind: 'ISSUE_TREE', targetId: String(root.treeId) }
        : model === 'knowledgeNode' || model === 'knowledgeRelation' ? { kind: 'KNOWLEDGE_GRAPH', targetId: projectId }
        : model === 'dataObject' ? { kind: 'DATA_MODEL', targetId: projectId }
        : { kind: areaOf(model) ?? 'PROJECT', targetId: projectId }),
      };
      const changes = lost.map(({ before, after, ...at }) => ({ ...at, before: after, after: before }));
      const name = nameIn(root)?.replace(/\s+/g, ' ').trim() ?? '';
      const label = `「${name.length > 20 ? `${name.slice(0, 20)}…` : name}」を復元`;
      await db.operationRecord.deleteMany({ where: { ...place, undoneById: actor.id, NOT: { undoneAt: null } } });
      await db.operationRecord.create({
        data: {
          ...place, userId: actor.id, viaApi: actor.viaApi, scope: scopeOf(place.kind, changes), label,
          changes: changes as unknown as Prisma.InputJsonValue, touches: touchesOf(changes, []),
        },
      });
      return { place, plan, label };
    });
    await this.tellTaskWebhooks(projectId, plan, actor.id);
    return { place, label };
  }

  /** 戻す・復元するときの書き込み。同じ名前のものがあって書けないときは、理由を伝える */
  private async writing<T>(work: (db: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    try {
      return await this.prisma.$transaction(work, { maxWait: 10_000, timeout: 60_000 });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('同じ名前のものが別にあるため、戻せませんでした。名前を変更してから、再度お試しください。');
      }
      throw error;
    }
  }

  private async restore(
    { projectId, targets }: HistoryView,
    userId: string,
    choose: (heads: Parameters<typeof chooseGoTo>[0]) => { direction: Direction; ids: string[] } | null,
  ): Promise<RestoreResult | null> {
    const done = await this.writing(async (db) => {
      await lock(db, projectId);
      const heads = await db.operationRecord.findMany({
        where: visibleOn(projectId, targets),
        orderBy: { seq: 'desc' },
        take: KEEP,
        select: { id: true, seq: true, userId: true, undoneAt: true, undoneById: true },
      });
      const picked = choose(heads);
      if (!picked || picked.ids.length === 0) return null;
      const { direction } = picked;
      const operations = await db.operationRecord.findMany({ where: { id: { in: picked.ids } }, orderBy: { seq: 'asc' } });
      const parts = operations.map((op) => op.changes as unknown as RowChange[]);
      const changes = parts.reduce<RowChange[]>((all, part) => mergeChanges(all, part), []);
      const plan = await dropMissingReferences(db, planRestore(changes, await readCurrent(db, changes), direction));
      const { rewritten, gone } = await this.keepLost(db, plan, parts, direction);
      await forgetDeleted(db, plan.create);
      await writePlan(db, plan);
      await returnFiles(db, plan.create);
      await keepDeleted(db, gone, plan.create, userId);
      for (const [index, op] of operations.entries()) {
        await db.operationRecord.update({
          where: { id: op.id },
          data: {
            ...(direction === 'undo' ? { undoneAt: new Date(), undoneById: userId } : { undoneAt: null, undoneById: null }),
            ...(rewritten ? { changes: parts[index] as unknown as Prisma.InputJsonValue } : {}),
          },
        });
      }
      const label = operations.length === 1 ? operations[0].label : `${operations.length}件の操作`;
      return { plan, result: { direction, label, count: operations.length, kept: plan.kept } };
    });
    if (!done) return null;
    await this.tellTaskWebhooks(projectId, done.plan, userId);
    return done.result;
  }

  /**
   * 「追加」を戻すと、あとから中に足したものも一緒に消える。逆の向きで元どおりにできるよう、
   * 消える行のいまの内容を、その操作の記録に書き足しておく。parts を書き換えたら rewritten。
   * gone は、消える行（控えとして残す）。
   */
  private async keepLost(
    db: Db,
    plan: RestorePlan,
    parts: RowChange[][],
    direction: Direction,
  ): Promise<{ rewritten: boolean; gone: RestorePlan['create'] }> {
    if (plan.remove.length === 0) return { rewritten: false, gone: [] };
    const roots: Record<string, string[]> = {};
    for (const { model, id } of plan.remove) (roots[model] ??= []).push(id);
    const [mine, dependents] = await Promise.all([
      readCurrent(db, plan.remove.map((row) => ({ ...row, before: null, after: null }))),
      readDependents(db, roots),
    ]);
    await keepFiles(db, [...plan.remove, ...(dependents.attachment ?? []).map(({ id }) => ({ model: 'attachment', id }))]);

    const known = new Map<string, RowChange>();
    const appears = (change: RowChange) => (direction === 'undo' ? change.before : change.after) === null;
    for (const change of parts.flat()) {
      const key = `${change.model}:${change.id}`;
      if (!known.has(key) || appears(change)) known.set(key, change);
    }
    const extra: RowChange[] = [];
    const gone: RestorePlan['create'] = [];
    for (const [model, rows] of Object.entries(combine(mine, dependents))) {
      const size = columnsOf(model).filter((key) => !(DELETED_MARKS as readonly string[]).includes(key)).length;
      for (const row of rows) {
        const whole = Object.keys(row).length >= size;
        const change = known.get(`${model}:${row.id}`);
        if (whole) {
          gone.push({ model, id: row.id, data: row });
          if (change && direction === 'undo' && change.before === null) change.after = row;
          else if (change && direction === 'redo' && change.after === null) change.before = row;
          else if (!change) extra.push({ model, id: row.id, before: null, after: row });
        } else if (!change) {
          const { id, ...links } = row;
          extra.push({ model, id, before: Object.fromEntries(Object.keys(links).map((key) => [key, null])), after: links });
        }
      }
    }
    const flipped = direction === 'undo' ? extra : extra.map(({ before, after, ...at }) => ({ ...at, before: after, after: before }));
    parts[direction === 'undo' ? 0 : parts.length - 1].push(...flipped);
    return { rewritten: true, gone };
  }

  /** タスクを戻したことも、タスクの変更を受け取っている外部の宛先に伝える */
  private async tellTaskWebhooks(projectId: string, plan: RestorePlan, userId: string): Promise<void> {
    const ids = (rows: { model: string; id: string }[]) => rows.filter((row) => row.model === 'task').map((row) => row.id);
    const [created, updated, removed] = [ids(plan.create), ids(plan.update), ids(plan.remove)];
    if (created.length + updated.length + removed.length === 0) return;
    try {
      const rows = await this.prisma.task.findMany({ where: { id: { in: [...created, ...updated] } } });
      for (const row of rows) {
        const event = created.includes(row.id) ? 'task.created' : 'task.updated';
        await this.taskWebhook.enqueueForEvent(projectId, event, row as unknown as TaskWebhookSnapshot, userId);
      }
      for (const id of removed) await this.taskWebhook.enqueueForEvent(projectId, 'task.deleted', { id, projectId }, userId);
    } catch (error) {
      console.error('[OperationHistory] failed to notify task webhooks:', error);
    }
  }
}

/** 同じプロジェクトへの記録と復元を1つずつにする（トランザクションが終わると外れる） */
async function lock(db: Db, projectId: string): Promise<void> {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`operation-history:${projectId}`}))`;
}

/** 前に消して控えにしていた行が、親と一緒に消えたことは、操作の文に書かない */
const isShown = (change: RowChange) => !change.before?.isDeleted && !change.after?.isDeleted;

function isOperation(kind: string, change: RowChange): boolean {
  if (change.before === null || change.after === null) return !isPartial(kind, change.model);
  // ER 図は、まだ位置の無いテーブルを開いたときに自動で並べる。人の操作ではない
  return !(kind === 'DATA_MODEL' && change.model === 'table' && change.before.erPositionX === 0 && change.before.erPositionY === 0);
}
