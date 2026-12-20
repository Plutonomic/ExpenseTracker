import { getDB } from './schema';
import { createRepo, type Repo } from './repo';

export * from './types';
export { ValidationError, type Repo, type DateRange } from './repo';

let repo: Promise<Repo> | null = null;

/** The app's single data-access object. */
export const getRepo = (): Promise<Repo> => (repo ??= getDB().then(createRepo));
