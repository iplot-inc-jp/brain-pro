import { cn } from '@/lib/utils';

export const SEGMENTED = 'inline-flex shrink-0 rounded-md bg-gray-100 p-0.5';
export const segmentClass = (active: boolean) =>
  cn(
    'inline-flex items-center gap-1 whitespace-nowrap rounded px-1.5 py-1 text-xs sm:px-2 font-medium transition-colors',
    active ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900',
  );
