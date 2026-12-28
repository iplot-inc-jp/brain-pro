import { CreateIngestionBatchUseCase, isOwnIngestionBlobUrl } from './create-ingestion-batch.use-case';
import { ValidationError } from '../../../domain';

const BLOB = 'https://store.public.blob.vercel-storage.com';

describe('isOwnIngestionBlobUrl', () => {
  it('このプロジェクトの取り込み領域だけを認める', () => {
    expect(isOwnIngestionBlobUrl('p1', `${BLOB}/ingestion/p1/f/a.pdf`)).toBe(true);
    expect(isOwnIngestionBlobUrl('p1', 'file:///srv/uploads/ingestion_p1_f_a.pdf')).toBe(true);
    expect(isOwnIngestionBlobUrl('p1', 'private-file:ingestion/p1/f/a.pdf')).toBe(true);
  });

  it.each([
    `${BLOB}/ingestion/p2/f/a.pdf`,
    `${BLOB}/ingestion/p2/f/a.pdf?x=ingestion/p1/`, // 自分のIDを後ろに書き足しただけ
    `${BLOB}/ingestion/p2/ingestion/p1/a.pdf`,
    `${BLOB}/ingestion/p1/../p2/a.pdf`,
    'file:///srv/uploads/ingestion_p2_f_ingestion_p1_a.pdf',
    'file:///srv/uploads/ingestion_p1_x/../ingestion_p2_f_a.pdf',
    'private-blob:ingestion/p1/a.pdf',
    'private-file:ingestion/p2/f/a.pdf',
    'private-file:ingestion/p1/../p2/a.pdf',
    'private-file:attachments/p1/a.pdf',
    'file:///etc/passwd',
    '',
  ])('%s は認めない', (url) => {
    expect(isOwnIngestionBlobUrl('p1', url)).toBe(false);
  });
});

describe('CreateIngestionBatchUseCase のソース検証', () => {
  const setup = () => {
    const saved: any[] = [];
    const useCase = new CreateIngestionBatchUseCase(
      { generateId: () => 'b1', save: jest.fn(), findById: jest.fn().mockResolvedValue(null) } as any,
      {
        generateId: () => `f${saved.length}`,
        saveMany: jest.fn(async (rows: any[]) => void saved.push(...rows)),
        setJobId: jest.fn(),
        findByBatchId: jest.fn(async () => saved),
      } as any,
      { findByProjectId: jest.fn().mockResolvedValue(null) } as any,
      { assertPrincipalAccess: jest.fn() } as any,
      { enqueue: jest.fn().mockResolvedValue({ id: 'j' }) } as any,
      { attachment: { findMany: jest.fn().mockResolvedValue([{ id: 'att-1' }]) } } as any,
    );
    const run = (file: any) =>
      useCase.execute({ userId: 'u', principal: { id: 'u' }, projectId: 'p1', files: [file] } as any);
    return { saved, run };
  };

  it('添付・Drive に付けられた blobUrl は無視する（検証を通らずに読まれるのを防ぐ）', async () => {
    const { saved, run } = setup();
    const blobUrl = `${BLOB}/ingestion/p2/secret.pdf`;
    await run({ sourceType: 'ATTACHMENT', sourceRef: 'att-1', filename: 'a.pdf', blobUrl });
    await run({ sourceType: 'DRIVE', sourceRef: 'drive-1', filename: 'b.pdf', blobUrl });
    expect(saved.map((f) => f.blobUrl)).toEqual([null, null]);
  });

  it('別プロジェクトのアップロードは拒否する', async () => {
    const { run } = setup();
    await expect(
      run({ sourceType: 'UPLOAD', filename: 'a.pdf', blobUrl: `${BLOB}/ingestion/p2/a.pdf?ingestion/p1/` }),
    ).rejects.toBeInstanceOf(ValidationError);
  });
});
