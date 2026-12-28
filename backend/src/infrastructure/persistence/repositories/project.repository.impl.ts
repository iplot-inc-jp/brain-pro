import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { Project, ProjectRepository } from '../../../domain';
import { PrismaService } from '../prisma/prisma.service';

/**
 * プロジェクトリポジトリ実装
 */
@Injectable()
export class ProjectRepositoryImpl implements ProjectRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findById(id: string): Promise<Project | null> {
    const data = await this.prisma.project.findUnique({
      where: { id },
    });

    if (!data) return null;

    return Project.reconstruct({
      id: data.id,
      organizationId: data.organizationId,
      name: data.name,
      slug: data.slug,
      description: data.description,
      createdAt: data.createdAt,
      updatedAt: data.updatedAt,
    });
  }

  async findByOrganizationId(organizationId: string): Promise<Project[]> {
    const data = await this.prisma.project.findMany({
      where: { organizationId },
      orderBy: { createdAt: 'desc' },
    });

    return data.map((p) =>
      Project.reconstruct({
        id: p.id,
        organizationId: p.organizationId,
        name: p.name,
        slug: p.slug,
        description: p.description,
        createdAt: p.createdAt,
        updatedAt: p.updatedAt,
      }),
    );
  }

  async findByOrganizationIdAndSlug(
    organizationId: string,
    slug: string,
  ): Promise<Project | null> {
    const data = await this.prisma.project.findUnique({
      where: {
        organizationId_slug: {
          organizationId,
          slug,
        },
      },
    });

    if (!data) return null;

    return Project.reconstruct({
      id: data.id,
      organizationId: data.organizationId,
      name: data.name,
      slug: data.slug,
      description: data.description,
      createdAt: data.createdAt,
      updatedAt: data.updatedAt,
    });
  }

  async existsByOrganizationIdAndSlug(
    organizationId: string,
    slug: string,
  ): Promise<boolean> {
    const count = await this.prisma.project.count({
      where: { organizationId, slug },
    });
    return count > 0;
  }

  async create(project: Project, creatorId: string | null): Promise<void> {
    await this.prisma.project.create({
      data: {
        id: project.id,
        organizationId: project.organizationId,
        name: project.name,
        slug: project.slug,
        description: project.description,
        createdAt: project.createdAt,
        updatedAt: project.updatedAt,
        ...(creatorId ? { members: { create: { userId: creatorId, accessLevel: 'EDIT' as const } } } : {}),
      },
    });
  }

  async save(project: Project): Promise<void> {
    await this.prisma.project.upsert({
      where: { id: project.id },
      create: {
        id: project.id,
        organizationId: project.organizationId,
        name: project.name,
        slug: project.slug,
        description: project.description,
        createdAt: project.createdAt,
        updatedAt: project.updatedAt,
      },
      update: {
        name: project.name,
        slug: project.slug,
        description: project.description,
        updatedAt: project.updatedAt,
      },
    });
  }

  /**
   * プロジェクトを配下のデータごと削除する（配下の表はすべて onDelete: Cascade / SetNull）。
   */
  async delete(id: string): Promise<void> {
    // ApiKey.projectId（複数紐付けキーでは先頭の1件）も Cascade なので、ほかのプロジェクトにも
    // 紐付くキーまで消えないよう、残る紐付けへ付け替えておく。
    const keys = await this.prisma.apiKey.findMany({
      where: { projectId: id },
      select: { id: true, projects: { select: { projectId: true } } },
    });
    const repointKeys = keys.flatMap((key) => {
      const rest = key.projects.find((p) => p.projectId !== id);
      return rest
        ? [this.prisma.apiKey.update({ where: { id: key.id }, data: { projectId: rest.projectId } })]
        : [];
    });

    await this.prisma.$transaction([
      ...repointKeys,
      // Project への外部キーを持たない表は自動では消えない
      this.prisma.projectKnowledgeSettings.deleteMany({ where: { projectId: id } }),
      this.prisma.project.delete({ where: { id } }),
    ]);
  }

  generateId(): string {
    return randomUUID();
  }
}

