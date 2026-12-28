import { SetMetadata } from '@nestjs/common';

export const FILE_TICKET_KEY = 'fileTicketAccess';

/**
 * Authorization の代わりに、ファイル用の券（`?t=`）でも開ける口。
 * 券で分かるのは「だれか」だけなので、付けた口は必ずプロジェクトの権限を確かめること。
 */
export const FileTicketAccess = () => SetMetadata(FILE_TICKET_KEY, true);
