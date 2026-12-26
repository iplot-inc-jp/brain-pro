import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import {
  IssueNode,
  IssueTree,
  IssueTreeType,
  IssueTreePattern,
  IIssueTreeRepository,
} from '../../../domain';
import { PrismaService } from '../prisma/prisma.service';
import {
  IssueTreeType as PrismaIssueTreeType,
  IssueTreePattern as PrismaIssueTreePattern,
  Prisma,
} from '@prisma/client';
import { ChangeTracker } from './changed-columns';
import { issueNodeSaveOp } from './issue-node.repository.impl';

function toColumns(tree: IssueTree) {
  return {
    type: tree.type as PrismaIssueTreeType,
    pattern: tree.pattern as PrismaIssueTreePattern,
    name: tree.name,
    rootQuestion: tree.rootQuestion,
  };
}

const tracker = new ChangeTracker<IssueTree, ReturnType<typeof toColumns>>();

/**
 * イシューツリーリポジトリ実装
 */
@Injectable()
export class IssueTreeRepositoryImpl implements IIssueTreeRepository {
  constructor(private readonly prisma: PrismaService) {}

  private toDomain(data: {
    id: string;
    projectId: string;
    type: PrismaIssueTreeType;
    pattern: PrismaIssueTreePattern;
    name: string;
    rootQuestion: string | null;
    createdAt: Date;
    updatedAt: Date;
  }): IssueTree {
    const tree = IssueTree.reconstruct({
      id: data.id,
      projectId: data.projectId,
      type: data.type as IssueTreeType,
      pattern: data.pattern as IssueTreePattern,
      name: data.name,
      rootQuestion: data.rootQuestion,
      createdAt: data.createdAt,
      updatedAt: data.updatedAt,
    });
    tracker.loaded(tree, toColumns(tree));
    return tree;
  }

  async findById(id: string): Promise<IssueTree | null> {
    const data = await this.prisma.issueTree.findUnique({
      where: { id },
    });

    if (!data) return null;

    return this.toDomain(data);
  }

  async findByProjectId(
    projectId: string,
    type?: IssueTreeType,
  ): Promise<IssueTree[]> {
    const data = await this.prisma.issueTree.findMany({
      where: { projectId },
      orderBy: { createdAt: 'desc' },
    });

    // 旧データは pattern と type の保存値が食い違うことがあるため、DB の type 列ではなく
    // 読み込み時に揃えた type（IssueTree.reconstruct）で絞り込む
    const trees = data.map((t) => this.toDomain(t));
    return type ? trees.filter((t) => t.type === type) : trees;
  }

  private saveOp(tree: IssueTree): Prisma.PrismaPromise<unknown> {
    const columns = toColumns(tree);
    const changed = tracker.changed(tree, columns);
    tracker.loaded(tree, columns);
    if (changed) {
      return this.prisma.issueTree.update({
        where: { id: tree.id },
        data: { ...changed, updatedAt: tree.updatedAt },
      });
    }
    return this.prisma.issueTree.upsert({
      where: { id: tree.id },
      create: {
        id: tree.id,
        projectId: tree.projectId,
        createdAt: tree.createdAt,
        updatedAt: tree.updatedAt,
        ...columns,
      },
      update: { ...columns, updatedAt: tree.updatedAt },
    });
  }

  async save(tree: IssueTree): Promise<void> {
    await this.saveOp(tree);
  }

  async saveWithNodes(tree: IssueTree, nodes: IssueNode[]): Promise<void> {
    await this.prisma.$transaction([
      this.saveOp(tree),
      ...nodes.map((node) => issueNodeSaveOp(this.prisma, node)),
    ]);
  }

  async merge({
    target,
    sourceId,
    moved,
    removedIds,
    targetRootId,
  }: Parameters<IIssueTreeRepository['merge']>[0]): Promise<void> {
    await this.prisma.$transaction([
      // 先にノードを移す。元のツリーを消すと、残っているノードも一緒に消えるため。
      ...moved.map((node) => issueNodeSaveOp(this.prisma, node)),
      this.prisma.gapItem.updateMany({
        where: { issueTreeId: sourceId },
        data: { issueTreeId: target.id },
      }),
      this.prisma.task.updateMany({
        where: { issueNodeId: { in: removedIds } },
        data: { issueNodeId: targetRootId },
      }),
      this.prisma.issueTree.delete({ where: { id: sourceId } }),
    ]);
  }

  async delete(id: string): Promise<void> {
    await this.prisma.issueTree.delete({
      where: { id },
    });
  }

  generateId(): string {
    return randomUUID();
  }
}
