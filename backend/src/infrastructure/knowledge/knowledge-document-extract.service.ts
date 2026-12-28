import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../persistence/prisma/prisma.service';
import { watchGone } from '../known-items/known-items';
import { ClaudeService, type ExtractInput } from '../services/claude.service';
import { CompanyKeyService } from '../services/company-key.service';
import { BlobStorageService } from '../services/blob-storage.service';
import { FileExtractionService, FileKind } from './file-extraction.service';
import { KnowledgeGraphService, type GraphWriteResult } from './knowledge-graph.service';
import type { ExtractionInput } from './lib/merge-plan';

/** 1回に読ませる文字数 */
const TEXT_PART = 40_000;
/** 名前をそろえるために見せる、今あるノードの数 */
const KNOWN_LABELS = 300;

/**
 * 文書1件をオンデマンドで AI に読ませ、ナレッジグラフにつなぐ。
 * バッチ取り込み（KnowledgeIngestionService）とは独立した「今この文書だけ読む」導線で、ジョブにはしない。
 */
@Injectable()
export class KnowledgeDocumentExtractService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly claude: ClaudeService,
    private readonly companyKey: CompanyKeyService,
    private readonly blob: BlobStorageService,
    private readonly extraction: FileExtractionService,
    private readonly graph: KnowledgeGraphService,
  ) {}

  /**
   * 文書を AI に読ませ、タグ・実体・関係をグラフにつなぐ。
   * 全文のある文書（画面で書いたもの・JSON で入れたもの・取り込んだもの）は全文を、
   * 無ければ添付ファイル（PDF・画像）を読む。
   */
  async extract(
    documentId: string,
    userId: string,
  ): Promise<{ created: GraphWriteResult; skipped?: 'NO_SOURCE' | 'AI_DISABLED' }> {
    const none = { nodes: 0, mentions: 0, relations: 0, known: [] };
    const doc = await this.prisma.knowledgeDocument.findUnique({
      where: { id: documentId },
      select: { projectId: true, title: true, contentText: true, sourceType: true, sourceRef: true, mimeType: true },
    });
    const text = doc?.contentText?.trim() ? doc.contentText : null;
    const attachmentId = doc?.sourceType === 'ATTACHMENT' ? doc.sourceRef : null;
    if (!doc || (!text && !attachmentId)) return { created: none, skipped: 'NO_SOURCE' };
    const { projectId } = doc;

    // 課金ガード（aiExtractionEnabled 既定 true）。鍵の解決やファイルの読み込みより前に止める。
    const settings = await this.prisma.projectKnowledgeSettings.findUnique({
      where: { projectId },
      select: { aiExtractionEnabled: true },
    });
    if (settings?.aiExtractionEnabled === false) return { created: none, skipped: 'AI_DISABLED' };

    const apiKey = await this.companyKey.resolveForProject(projectId, userId);
    if (!apiKey) {
      throw new BadRequestException(
        'Anthropic APIキーが未設定です（会社設定・個人設定・環境変数のいずれにも見つかりません）',
      );
    }

    const known = await this.prisma.knowledgeNode.findMany({
      where: { projectId },
      select: { label: true },
      orderBy: { mentionCount: 'desc' },
      take: KNOWN_LABELS,
    });
    const knownLabels = known.map((node) => node.label);
    const removedLabels = (await watchGone(this.prisma, 'knowledgeNode', { projectId }, knownLabels)).names.slice(0, KNOWN_LABELS);
    const inputs = text ? this.textInputs(text, doc.title) : [await this.fileInput(attachmentId!, doc)];
    const found: ExtractionInput = { summary: '', tags: [], entities: [], relations: [] };
    for (const input of inputs) {
      const part = await this.claude.extractKnowledge({ ...input, knownLabels, ...(removedLabels.length > 0 && { removedLabels }) }, apiKey, undefined, {
        projectId,
        area: 'KNOWLEDGE_EXTRACTION',
        userId,
      });
      found.tags.push(...part.tags);
      found.entities.push(...part.entities);
      found.relations.push(...part.relations);
    }
    return { created: await this.graph.write(projectId, documentId, found) };
  }

  /** 長い文書は分ける（1回の返事が途中で切れないように）。 */
  private textInputs(text: string, filename: string): ExtractInput[] {
    const parts: ExtractInput[] = [];
    for (let at = 0; at < text.length; at += TEXT_PART) parts.push({ text: text.slice(at, at + TEXT_PART), filename });
    return parts;
  }

  private async fileInput(
    attachmentId: string,
    doc: { projectId: string; title: string; mimeType: string | null },
  ): Promise<ExtractInput> {
    const { bytes, mimeType, filename } = await this.loadAttachmentBytes(attachmentId, doc.projectId);
    const name = filename ?? doc.title;
    const kind = this.extraction.classify(mimeType ?? doc.mimeType, name);
    const { text } = await this.extraction.extractText(kind, bytes);
    return this.buildExtractInput(kind, bytes, text ?? null, name);
  }

  /**
   * 添付（Attachment）の bytes を取得する。data(DB) → blobUrl(fetch) → disk の順でフォールバック。
   * attachment.controller の serveFile と同じ優先順位（DB Bytes 最優先、client 直アップロードは Blob、
   * 旧ローカルはディスク）。projectId にスコープしてクロスプロジェクト流出を防ぐ。
   */
  private async loadAttachmentBytes(
    attachmentId: string,
    projectId: string,
  ): Promise<{ bytes: Buffer; mimeType: string | null; filename: string | null }> {
    const att = await this.prisma.attachment.findFirst({
      where: { id: attachmentId, projectId },
      select: {
        data: true,
        blobUrl: true,
        url: true,
        mimeType: true,
        filename: true,
      },
    });
    if (!att) {
      throw new BadRequestException(
        '元のファイルが見つかりません（削除されたか、別のプロジェクトのものです）',
      );
    }
    // 1. DB Bytes（新方式）。
    if (att.data) {
      return {
        bytes: Buffer.from(att.data),
        mimeType: att.mimeType,
        filename: att.filename,
      };
    }
    // 2. client 直アップロード（Vercel Blob 公開 URL）。
    if (att.blobUrl) {
      const bytes = await this.blob.read(att.blobUrl);
      return { bytes, mimeType: att.mimeType, filename: att.filename };
    }
    // 3. 旧方式: ディスク参照（`/uploads/...` 配信パス → ディスク絶対パス）。
    const bytes = await this.blob.readUploadFile(
      this.attachmentDiskPath(att.url),
    );
    return { bytes, mimeType: att.mimeType, filename: att.filename };
  }

  /** Attachment の配信パス（/uploads/...）をディスク絶対パスへ（ingestion service と同一ロジック）。 */
  private attachmentDiskPath(url: string): string {
    const uploadDir = process.env.UPLOAD_DIR || `${process.cwd()}/uploads`;
    const name = url.replace(/^.*\/uploads\//, '').replace(/^\/+/, '');
    return `${uploadDir}/${name}`;
  }

  /**
   * ファイル種別に応じた Claude 入力（pdf/image/text）を組み立てる。
   * KnowledgeIngestionService.buildExtractInput と同一ロジック（private のため replicate）。
   */
  private buildExtractInput(
    kind: FileKind,
    bytes: Buffer,
    text: string | null,
    filename: string,
  ): {
    text?: string;
    pdfBase64?: string;
    images?: { base64: string; mimeType: string }[];
    filename: string;
  } {
    if (kind === 'pdf') {
      return { pdfBase64: bytes.toString('base64'), filename };
    }
    if (kind === 'image') {
      return {
        images: [{ base64: bytes.toString('base64'), mimeType: this.guessMime(filename) }],
        filename,
      };
    }
    return { text: text ?? '', filename };
  }

  /** 拡張子から画像 MIME を推定（image 入力の media_type 用）。 */
  private guessMime(filename: string): string {
    const ext = (/\.([a-z0-9]+)$/i.exec(filename || '')?.[1] || '').toLowerCase();
    switch (ext) {
      case 'png':
        return 'image/png';
      case 'jpg':
      case 'jpeg':
        return 'image/jpeg';
      case 'webp':
        return 'image/webp';
      case 'gif':
        return 'image/gif';
      default:
        return 'application/octet-stream';
    }
  }
}
