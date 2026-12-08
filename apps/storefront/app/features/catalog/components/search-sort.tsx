import { useSearchParams } from 'react-router';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@spareparts/ui/components/ui/select';

/** URL-backed result ordering control. */
const OPTIONS = [
  { value: 'relevance', label: 'Relevance' },
  { value: 'newest', label: 'Newest' },
  { value: 'name-asc', label: 'Name A to Z' },
  { value: 'name-desc', label: 'Name Z to A' },
] as const;

export type SearchSortValue = (typeof OPTIONS)[number]['value'];

export function SearchSort() {
  const [params, setParams] = useSearchParams();
  const value = (params.get('sort') as SearchSortValue) ?? 'relevance';

  const update = (next: string) => {
    const nextParams = new URLSearchParams(params);
    if (next === 'relevance') nextParams.delete('sort');
    else nextParams.set('sort', next);
    nextParams.delete('page');
    setParams(nextParams, { preventScrollReset: true });
  };

  return (
    <div className="flex items-center gap-2">
      <span className="text-xs font-medium text-muted-foreground">Sort</span>
      <Select value={value} onValueChange={update}>
        <SelectTrigger className="min-h-10 w-36 sm:min-h-9" aria-label="Sort results">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {OPTIONS.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
