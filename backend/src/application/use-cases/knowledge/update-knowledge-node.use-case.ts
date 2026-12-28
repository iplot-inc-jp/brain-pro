import { ConflictException, Inject, Injectable } from '@nestjs/common';
import {
  IKnowledgeRepository,
  KNOWLEDGE_REPOSITORY,
  EntityNotFoundError,
  KnowledgeNodeTypeValue,
} from '../../../domain';
import {
  ProjectAccessService,
  AccessPrincipal,
} from '../../../infrastructure/services/project-access.service';
import {
  KnowledgeNodeOutput,
  toKnowledgeNodeOutput,
} from './knowledge-output';

export interface UpdateKnowledgeNodeInput {
  userId: string;
  principal: AccessPrincipal;
  id: string;
  label?: string;
  description?: string | null;
  color?: string | null;
  positionX?: number | null;
  positionY?: number | null;
  entityKind?: string | null;
  type?: KnowledgeNodeTypeValue;
}

/**
 * ナレッジノード更新ユースケース（label / description / color / position / entityKind / type）。
 */
@Injectable()
export class UpdateKnowledgeNodeUseCase {
  constructor(
    @Inject(KNOWLEDGE_REPOSITORY)
    private readonly knowledgeRepository: IKnowledgeRepository,
    private readonly projectAccess: ProjectAccessService,
  ) {}

  async execute(
    input: UpdateKnowledgeNodeInput,
  ): Promise<KnowledgeNodeOutput> {
    const node = await this.knowledgeRepository.findNodeById(input.id);
    if (!node) {
      throw new EntityNotFoundError('KnowledgeNode', input.id);
    }
    await this.projectAccess.assertPrincipalAccess(
      input.principal,
      node.projectId,
      'edit',
    );

    node.update({
      label: input.label,
      description: input.description,
      color: input.color,
      positionX: input.positionX,
      positionY: input.positionY,
      entityKind: input.entityKind,
      type: input.type,
    });
    try {
      await this.knowledgeRepository.saveNode(node);
    } catch (e) {
      // 同じ種別・同じ名前のノードは1つだけ（@@unique [projectId, type, normalizedLabel]）
      if ((e as { code?: string })?.code === 'P2002') {
        throw new ConflictException(
          `同じ種類のノードに「${node.label}」が既にあります。別の名前に変更するか、既存のノードを使用してください`,
        );
      }
      throw e;
    }

    return toKnowledgeNodeOutput(node);
  }
}
