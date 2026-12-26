import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsNotEmpty, IsOptional, IsString } from 'class-validator';

/** 2本の課題ツリーを1本にまとめる */
export class MergeIssueTreesRequestDto {
  @ApiProperty({ description: '中身を移すツリーのID。まとめ終わると、このツリーは無くなる。' })
  @IsString()
  @IsNotEmpty()
  sourceTreeId: string;

  @ApiPropertyOptional({ description: 'true なら、移る件数を返すだけで何も変えない' })
  @IsOptional()
  @IsBoolean()
  dryRun?: boolean;
}

export class MergeIssueTreesResponseDto {
  @ApiProperty({ description: '残したツリーのID' })
  treeId: string;

  @ApiProperty({ description: '移すカードの数' })
  moved: number;

  @ApiProperty({ description: 'そのうち、元になった原因の下に入る数' })
  underCause: number;
}
