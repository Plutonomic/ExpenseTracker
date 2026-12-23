import { getDB } from './schema';
import { createRepo, type Repo } from './repo';

export * from './types';
export { OWNER } from './seed';
export { ValidationError, budgetLevel, type Repo, type DateRange, type TxnFilter, type CardStatus, type Summary, type BudgetRow, type BudgetReport, type BudgetLevel } from './repo';

let repo: Promise<Repo> | null = null;

/** The app's single data-access object. */
export const getRepo = (): Promise<Repo> => (repo ??= getDB().then(createRepo));
