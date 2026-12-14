import { SearchVisibilityError } from '../visibility/search-visibility.evaluator';

export class SearchUnavailableError extends Error {
  constructor(message = 'Search is temporarily unavailable', options?: ErrorOptions) {
    super(message, options);
    this.name = 'SearchUnavailableError';
  }
}

export async function executeWithSearchAvailability<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof SearchVisibilityError) throw error;
    if (error instanceof SearchUnavailableError) throw error;
    throw new SearchUnavailableError(undefined, { cause: error });
  }
}
