/** A policy as employees and candidates read it. */
export interface CompanyPolicyView {
  id: string;
  title: string;
  content: string;
  version: number;
  updatedAt: Date;
  updatedByName: string;
}

/** HR's list row: also hidden ones, with their position. */
export interface CompanyPolicyManageView extends CompanyPolicyView {
  sortOrder: number;
  isActive: boolean;
  createdAt: Date;
  createdByName: string;
}

/** One saved version, newest first. */
export interface CompanyPolicyVersionView {
  id: string;
  version: number;
  title: string;
  content: string;
  note: string | null;
  at: Date;
  byName: string;
}

/** What a letter annexure prints. */
export interface CompanyPolicySection {
  title: string;
  content: string;
}
