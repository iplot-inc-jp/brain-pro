import { BaseEntity } from './base.entity';
import { ValidationError } from '../errors';

/** MAIN=プロジェクト全体の図（1枚。業務フローと同期） / EXTRA=追加の図（何枚でも。手描き） / FLOW=業務フローごとの図 */
export type DfdDiagramKind = 'MAIN' | 'EXTRA' | 'FLOW';

export interface DfdDiagramFields {
  title: string | null;
  docId: string | null;
  authorName: string | null;
  approverName: string | null;
  /** 追加の図の並び順 */
  order: number;
}

export interface CreateDfdDiagramProps extends Partial<DfdDiagramFields> {
  projectId: string;
  flowId?: string | null;
  isExtra?: boolean;
}

export interface ReconstructDfdDiagramProps extends DfdDiagramFields {
  id: string;
  projectId: string;
  flowId: string | null;
  isExtra: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/** DFD（データフロー図）の図ヘッダ。種類は kind を見る（flowId=null だけでは全体の図と追加の図を区別できない） */
export class DfdDiagram extends BaseEntity {
  private readonly _projectId: string;
  private readonly _flowId: string | null;
  private readonly _isExtra: boolean;
  private _fields: DfdDiagramFields;

  private constructor(
    id: string,
    projectId: string,
    flowId: string | null,
    isExtra: boolean,
    fields: DfdDiagramFields,
    createdAt: Date,
    updatedAt: Date,
  ) {
    super(id, createdAt, updatedAt);
    this._projectId = projectId;
    this._flowId = flowId;
    this._isExtra = isExtra;
    this._fields = fields;
  }

  static create(props: CreateDfdDiagramProps, id: string): DfdDiagram {
    if (!props.projectId) throw new ValidationError('Project ID is required');
    if (props.isExtra && props.flowId) {
      throw new ValidationError('Extra diagram cannot belong to a business flow');
    }
    const now = new Date();
    return new DfdDiagram(
      id,
      props.projectId,
      props.flowId ?? null,
      props.isExtra ?? false,
      {
        title: props.title ?? null,
        docId: props.docId ?? null,
        authorName: props.authorName ?? null,
        approverName: props.approverName ?? null,
        order: props.order ?? 0,
      },
      now,
      now,
    );
  }

  static reconstruct(props: ReconstructDfdDiagramProps): DfdDiagram {
    return new DfdDiagram(
      props.id,
      props.projectId,
      props.flowId,
      props.isExtra,
      {
        title: props.title,
        docId: props.docId,
        authorName: props.authorName,
        approverName: props.approverName,
        order: props.order,
      },
      props.createdAt,
      props.updatedAt,
    );
  }

  /** 部分更新（渡されたキーのみ上書き） */
  update(patch: Partial<DfdDiagramFields>): void {
    if ('title' in patch) this._fields.title = patch.title ?? null;
    if ('docId' in patch) this._fields.docId = patch.docId ?? null;
    if ('authorName' in patch) this._fields.authorName = patch.authorName ?? null;
    if ('approverName' in patch) this._fields.approverName = patch.approverName ?? null;
    if (patch.order !== undefined) this._fields.order = patch.order;
    this.touch();
  }

  get projectId(): string { return this._projectId; }
  get flowId(): string | null { return this._flowId; }
  get isExtra(): boolean { return this._isExtra; }
  get kind(): DfdDiagramKind {
    if (this._flowId) return 'FLOW';
    return this._isExtra ? 'EXTRA' : 'MAIN';
  }
  get fields(): DfdDiagramFields { return { ...this._fields }; }
}
