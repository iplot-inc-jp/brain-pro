/**
 * 会議の全文（文字起こし）から、話した文だけを取り出す。
 * 時刻（[00:01]・話者 (0:01):）と、名前ではない話者の印（A: など）は落とす。話者の名前は残す。
 */
export function spokenText(transcript: string | null | undefined): string {
  return (transcript ?? '')
    .split('\n')
    .map((line) =>
      line
        .trim()
        .replace(/^#{1,6}\s*(?:\d+:)?\d+:\d{2}\s*$/, '')
        .replace(/^\[(?:\d+:)?\d+:\d{2}\]\s*/, '')
        .replace(/^([^:：]{1,30}?)\s*\((?:\d+:)?\d+:\d{2}\)\s*[:：]\s*/, '$1: ')
        .replace(/^(?:[A-Z]|話者\s*\d+)\s*[:：]\s*/, ''),
    )
    .filter(Boolean)
    .join('\n');
}
